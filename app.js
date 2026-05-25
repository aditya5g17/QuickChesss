require('dotenv').config();

const express = require('express');
const socketIo = require('socket.io');
const http = require('http');
const ChessPkg = require('chess.js');
const Chess = ChessPkg.Chess || ChessPkg;
const path = require('path');
const crypto = require('crypto');
const { MongoClient, ObjectId } = require('mongodb');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
    cors: { origin: '*', methods: ['GET', 'POST'] }
});

app.set('view engine', 'ejs');
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: false }));

const MONGODB_URI = process.env.MONGODB_URI || '';
const MONGODB_DB = process.env.MONGODB_DB || 'chess_app';
const SESSION_COOKIE_NAME = 'sid';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_RATING = 400;
const ELO_K_FACTOR = 24;
const DEFAULT_TIME_CONTROL = {
    preset: 'blitz',
    mode: 'increment',
    baseSeconds: 300,
    bonusSeconds: 0
};
const sessions = new Map(); // sid -> { userId, username, expiresAt }
let mongoClient = null;
let usersCollection = null;

function parseCookies(cookieHeader = '') {
    return cookieHeader.split(';').reduce((acc, pair) => {
        const idx = pair.indexOf('=');
        if (idx === -1) return acc;
        const key = pair.slice(0, idx).trim();
        const value = pair.slice(idx + 1).trim();
        if (key) acc[key] = decodeURIComponent(value);
        return acc;
    }, {});
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
    const hash = crypto.pbkdf2Sync(password, salt, 120000, 64, 'sha512').toString('hex');
    return { salt, hash };
}

function verifyPassword(password, salt, expectedHash) {
    const { hash } = hashPassword(password, salt);
    return hash === expectedHash;
}

async function connectMongo() {
    if (!MONGODB_URI) {
        throw new Error('MONGODB_URI is missing. Set it to your MongoDB Atlas connection string.');
    }
    mongoClient = new MongoClient(MONGODB_URI);
    await mongoClient.connect();
    const db = mongoClient.db(MONGODB_DB);
    usersCollection = db.collection('users');
    await usersCollection.createIndex({ usernameLower: 1 }, { unique: true });
    console.log(`[DB] Connected to MongoDB (${MONGODB_DB})`);
}

function setSessionCookie(res, sid) {
    const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
    res.setHeader(
        'Set-Cookie',
        `${SESSION_COOKIE_NAME}=${encodeURIComponent(sid)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAgeSec}`
    );
}

function clearSessionCookie(res) {
    res.setHeader(
        'Set-Cookie',
        `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`
    );
}

function createSession(userId, username, options = {}) {
    const sid = crypto.randomBytes(24).toString('hex');
    sessions.set(sid, {
        userId,
        username,
        isGuest: !!options.isGuest,
        expiresAt: Date.now() + SESSION_TTL_MS
    });
    return sid;
}

function createGuestUsername() {
    return `Guest-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

function getSessionFromRequest(req) {
    const cookies = parseCookies(req.headers.cookie || '');
    const sid = cookies[SESSION_COOKIE_NAME];
    if (!sid) return null;

    const session = sessions.get(sid);
    if (!session) return null;

    if (session.expiresAt <= Date.now()) {
        sessions.delete(sid);
        return null;
    }

    // Sliding expiration
    session.expiresAt = Date.now() + SESSION_TTL_MS;
    return {
        sid,
        userId: session.userId,
        username: session.username,
        isGuest: !!session.isGuest
    };
}

function sanitizeMessage(input) {
    if (!input) return '';
    return String(input).slice(0, 140);
}

function expectedScore(playerRating, opponentRating) {
    return 1 / (1 + Math.pow(10, (opponentRating - playerRating) / 400));
}

function computeEloChange(playerRating, opponentRating, actualScore) {
    const expected = expectedScore(playerRating, opponentRating);
    return Math.round(ELO_K_FACTOR * (actualScore - expected));
}

function isFiftyMoveDraw(game) {
    if (!game) return false;
    if (typeof game.isDrawByFiftyMoves === 'function') return game.isDrawByFiftyMoves();
    if (typeof game.isFiftyMoves === 'function') return game.isFiftyMoves();
    const fen = typeof game.fen === 'function' ? game.fen() : '';
    const parts = fen.split(' ');
    const halfMoveClock = Number(parts[4] || 0);
    return Number.isFinite(halfMoveClock) && halfMoveClock >= 100;
}

function parseCreateGamePayload(payload) {
    if (typeof payload === 'string') {
        return { requestedRoomId: payload, requestedTimeControl: null };
    }
    if (payload && typeof payload === 'object') {
        return {
            requestedRoomId: typeof payload.roomId === 'string' ? payload.roomId : '',
            requestedTimeControl: payload.timeControl || null
        };
    }
    return { requestedRoomId: '', requestedTimeControl: null };
}

function normalizeTimeControl(timeControlInput) {
    if (!timeControlInput || typeof timeControlInput !== 'object') {
        return { ...DEFAULT_TIME_CONTROL };
    }

    const preset = typeof timeControlInput.preset === 'string'
        ? timeControlInput.preset.toLowerCase()
        : DEFAULT_TIME_CONTROL.preset;
    const mode = timeControlInput.mode === 'delay' ? 'delay' : 'increment';

    const baseSecondsRaw = Number(timeControlInput.baseSeconds);
    const bonusSecondsRaw = Number(timeControlInput.bonusSeconds);

    const baseSeconds = Number.isFinite(baseSecondsRaw)
        ? Math.max(30, Math.min(3600, Math.floor(baseSecondsRaw)))
        : DEFAULT_TIME_CONTROL.baseSeconds;
    const bonusSeconds = Number.isFinite(bonusSecondsRaw)
        ? Math.max(0, Math.min(60, Math.floor(bonusSecondsRaw)))
        : DEFAULT_TIME_CONTROL.bonusSeconds;

    return { preset, mode, baseSeconds, bonusSeconds };
}

function getAuthFromSocketHandshake(handshakeHeaders) {
    const cookies = parseCookies((handshakeHeaders && handshakeHeaders.cookie) || '');
    const sid = cookies[SESSION_COOKIE_NAME];
    if (!sid) return null;

    const session = sessions.get(sid);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
        sessions.delete(sid);
        return null;
    }

    session.expiresAt = Date.now() + SESSION_TTL_MS;
    return {
        sid,
        userId: session.userId,
        username: session.username,
        isGuest: !!session.isGuest
    };
}

async function ensureUserRatingFields(userDoc) {
    if (!userDoc || !userDoc._id || !usersCollection) return userDoc;
    const patch = {};
    if (typeof userDoc.rating !== 'number') patch.rating = DEFAULT_RATING;
    if (typeof userDoc.gamesPlayed !== 'number') patch.gamesPlayed = 0;
    if (typeof userDoc.wins !== 'number') patch.wins = 0;
    if (typeof userDoc.losses !== 'number') patch.losses = 0;
    if (typeof userDoc.draws !== 'number') patch.draws = 0;
    if (Object.keys(patch).length === 0) return userDoc;

    await usersCollection.updateOne({ _id: userDoc._id }, { $set: patch });
    return { ...userDoc, ...patch };
}

async function getPublicUserProfile(userId, fallbackUsername = null) {
    if ((!userId && !fallbackUsername) || !usersCollection) return null;
    let user = null;
    try {
        if (userId && ObjectId.isValid(userId)) {
            user = await usersCollection.findOne(
                { _id: new ObjectId(userId) },
                { projection: { username: 1, rating: 1, gamesPlayed: 1, wins: 1, losses: 1, draws: 1 } }
            );
        } else if (fallbackUsername) {
            user = await usersCollection.findOne(
                { usernameLower: fallbackUsername.toLowerCase() },
                { projection: { username: 1, rating: 1, gamesPlayed: 1, wins: 1, losses: 1, draws: 1 } }
            );
        }
    } catch (err) {
        console.error('[DB] Failed to fetch user profile:', err);
    }

    if (!user) {
        return {
            username: fallbackUsername || 'player',
            rating: DEFAULT_RATING,
            gamesPlayed: 0,
            wins: 0,
            losses: 0,
            draws: 0
        };
    }

    user = await ensureUserRatingFields(user);

    return {
        username: user.username,
        rating: typeof user.rating === 'number' ? user.rating : DEFAULT_RATING,
        gamesPlayed: typeof user.gamesPlayed === 'number' ? user.gamesPlayed : 0,
        wins: typeof user.wins === 'number' ? user.wins : 0,
        losses: typeof user.losses === 'number' ? user.losses : 0,
        draws: typeof user.draws === 'number' ? user.draws : 0
    };
}

async function getRoomPlayerProfile(userId, fallbackUsername, isGuest = false) {
    if (isGuest) {
        return {
            username: fallbackUsername || 'Guest',
            rating: 'Unrated'
        };
    }

    const profile = await getPublicUserProfile(userId, fallbackUsername);
    return {
        username: profile ? profile.username : (fallbackUsername || 'player'),
        rating: profile ? profile.rating : DEFAULT_RATING
    };
}

function isRoomRated(room) {
    if (!room) return false;
    return !!(
        room.whiteUserId &&
        room.blackUserId &&
        !room.whiteIsGuest &&
        !room.blackIsGuest
    );
}

async function applyRatingUpdateForRoom(room, result) {
    if (!room || room.ratingApplied) return null;
    if (!usersCollection) return null;
    if (!isRoomRated(room)) return null;

    const whiteProfile = await getPublicUserProfile(room.whiteUserId, room.whiteUsername);
    const blackProfile = await getPublicUserProfile(room.blackUserId, room.blackUsername);
    if (!whiteProfile || !blackProfile) return null;

    const whiteRating = whiteProfile.rating;
    const blackRating = blackProfile.rating;

    let whiteScore = 0.5;
    let blackScore = 0.5;
    if (result === 'w') {
        whiteScore = 1;
        blackScore = 0;
    } else if (result === 'b') {
        whiteScore = 0;
        blackScore = 1;
    }

    const whiteDelta = computeEloChange(whiteRating, blackRating, whiteScore);
    const blackDelta = computeEloChange(blackRating, whiteRating, blackScore);
    const whiteNewRating = whiteRating + whiteDelta;
    const blackNewRating = blackRating + blackDelta;

    const whiteInc = { gamesPlayed: 1, wins: 0, losses: 0, draws: 0 };
    const blackInc = { gamesPlayed: 1, wins: 0, losses: 0, draws: 0 };
    if (result === 'w') {
        whiteInc.wins = 1;
        blackInc.losses = 1;
    } else if (result === 'b') {
        whiteInc.losses = 1;
        blackInc.wins = 1;
    } else {
        whiteInc.draws = 1;
        blackInc.draws = 1;
    }

    await Promise.all([
        usersCollection.updateOne(
            { _id: new ObjectId(room.whiteUserId) },
            {
                $set: { rating: whiteNewRating, lastGameAt: new Date() },
                $inc: whiteInc
            }
        ),
        usersCollection.updateOne(
            { _id: new ObjectId(room.blackUserId) },
            {
                $set: { rating: blackNewRating, lastGameAt: new Date() },
                $inc: blackInc
            }
        )
    ]);

    room.ratingApplied = true;
    room.whiteRating = whiteNewRating;
    room.blackRating = blackNewRating;

    return {
        white: {
            username: room.whiteUsername,
            oldRating: whiteRating,
            newRating: whiteNewRating,
            delta: whiteDelta
        },
        black: {
            username: room.blackUsername,
            oldRating: blackRating,
            newRating: blackNewRating,
            delta: blackDelta
        }
    };
}

app.use((req, res, next) => {
    const auth = getSessionFromRequest(req);
    req.auth = auth;
    res.locals.authUser = auth ? auth.username : null;
    res.locals.isGuestUser = auth ? !!auth.isGuest : false;
    next();
});

function requireAuth(req, res, next) {
    if (!req.auth) {
        return res.redirect('/login?error=Please%20login%20or%20continue%20as%20guest%20to%20enter%20the%20game');
    }
    next();
}


// Landing page
app.get('/', (req, res) => {
    res.render('landing');
});

app.get('/login', (req, res) => {
    res.render('login', {
        message: sanitizeMessage(req.query.message),
        error: sanitizeMessage(req.query.error),
        isGuestUser: !!(req.auth && req.auth.isGuest)
    });
});

app.get('/guest', (req, res) => {
    if (req.auth && !req.auth.isGuest) {
        return res.redirect('/game');
    }

    let guestAuth = req.auth;
    if (!guestAuth) {
        const guestUsername = createGuestUsername();
        const sid = createSession(null, guestUsername, { isGuest: true });
        setSessionCookie(res, sid);
        guestAuth = {
            sid,
            userId: null,
            username: guestUsername,
            isGuest: true
        };
        req.auth = guestAuth;
        res.locals.authUser = guestAuth.username;
        res.locals.isGuestUser = true;
    }

    res.render('guest', {
        guestUsername: guestAuth.username,
        error: sanitizeMessage(req.query.error)
    });
});

app.get('/register', (req, res) => {
    res.render('register', {
        message: sanitizeMessage(req.query.message),
        error: sanitizeMessage(req.query.error)
    });
});

app.post('/signup', async (req, res) => {
    try {
        if (!usersCollection) {
            return res.redirect('/register?error=Database%20not%20ready.%20Try%20again');
        }

        const username = (req.body.username || '').trim();
        const password = req.body.password || '';
        const confirmPassword = req.body.confirmPassword || '';

        if (!/^[a-zA-Z0-9_.-]{3,30}$/.test(username)) {
            return res.redirect('/register?error=Username%20must%20be%203-30%20chars%20(letters%2C%20numbers%2C%20_%2C%20.%2C%20-)');
        }
        if (password.length < 6) {
            return res.redirect('/register?error=Password%20must%20be%20at%20least%206%20characters');
        }
        if (password !== confirmPassword) {
            return res.redirect('/register?error=Passwords%20do%20not%20match');
        }

        const usernameLower = username.toLowerCase();
        const exists = await usersCollection.findOne({ usernameLower }, { projection: { _id: 1 } });
        if (exists) {
            return res.redirect('/register?error=Username%20already%20exists');
        }

        const { salt, hash } = hashPassword(password);
        await usersCollection.insertOne({
            username,
            usernameLower,
            passwordHash: hash,
            salt,
            createdAt: new Date(),
            rating: DEFAULT_RATING,
            gamesPlayed: 0,
            wins: 0,
            losses: 0,
            draws: 0
        });

        const createdUser = await usersCollection.findOne(
            { usernameLower },
            { projection: { _id: 1, username: 1 } }
        );
        if (!createdUser) {
            return res.redirect('/register?error=Could%20not%20create%20account%20session');
        }

        const sid = createSession(createdUser._id.toString(), createdUser.username);
        setSessionCookie(res, sid);
        return res.redirect('/game');
    } catch (err) {
        if (err && err.code === 11000) {
            return res.redirect('/register?error=Username%20already%20exists');
        }
        console.error('[AUTH] Signup error:', err);
        return res.redirect('/register?error=Could%20not%20sign%20up%20right%20now');
    }
});

app.post('/login', async (req, res) => {
    try {
        if (!usersCollection) {
            return res.redirect('/login?error=Database%20not%20ready.%20Try%20again');
        }

        const username = (req.body.username || '').trim();
        const password = req.body.password || '';

        if (!username || !password) {
            return res.redirect('/login?error=Enter%20username%20and%20password');
        }

        let user = await usersCollection.findOne({ usernameLower: username.toLowerCase() });
        if (!user || !verifyPassword(password, user.salt, user.passwordHash)) {
            return res.redirect('/login?error=Invalid%20username%20or%20password');
        }
        user = await ensureUserRatingFields(user);

        const sid = createSession(user._id.toString(), user.username);
        setSessionCookie(res, sid);
        return res.redirect('/game');
    } catch (err) {
        console.error('[AUTH] Login error:', err);
        return res.redirect('/login?error=Could%20not%20login%20right%20now');
    }
});

app.post('/logout', (req, res) => {
    const cookies = parseCookies(req.headers.cookie || '');
    const sid = cookies[SESSION_COOKIE_NAME];
    if (sid) {
        sessions.delete(sid);
    }
    clearSessionCookie(res);
    return res.redirect('/login?message=Logged%20out%20successfully');
});

// Main chess game page
app.get('/game', requireAuth, async (req, res) => {
    res.render('index', {
        title: 'Chess Game',
        username: req.auth.username,
        userRating: req.auth.isGuest
            ? null
            : ((await getPublicUserProfile(req.auth.userId, req.auth.username)) || {}).rating ?? DEFAULT_RATING,
        isGuest: !!req.auth.isGuest
    });
});

// ============================================
// Game State Management
// ============================================

// In-memory storage: rooms and games
const rooms = {}; // { roomId: { whitePlayer, blackPlayer, gameState, chess, moveHistory } }
const playerToRoom = {}; // { socketId: roomId }
const playerRoles = {}; // { socketId: 'w' | 'b' | 'spectator' }

function generateRoomId() {
    return 'room_' + Math.random().toString(36).substr(2, 9);
}

function isValidRoomId(roomId) {
    return typeof roomId === 'string' && /^[a-zA-Z0-9_-]{3,32}$/.test(roomId);
}

function createClockState(timeControl) {
    const baseMs = timeControl.baseSeconds * 1000;
    return {
        preset: timeControl.preset,
        mode: timeControl.mode,
        baseMs,
        bonusMs: timeControl.bonusSeconds * 1000,
        whiteMs: baseMs,
        blackMs: baseMs,
        running: false,
        turnStartedAt: null,
        timeoutHandle: null
    };
}

function getClockTimeSpent(clock, elapsedMs) {
    if (clock.mode === 'delay') {
        return Math.max(0, elapsedMs - clock.bonusMs);
    }
    return elapsedMs;
}

function clearRoomTimeout(room) {
    if (room.clock && room.clock.timeoutHandle) {
        clearTimeout(room.clock.timeoutHandle);
        room.clock.timeoutHandle = null;
    }
}

function getClockSnapshot(room, now = Date.now()) {
    if (!room || !room.clock) return null;
    const clock = room.clock;
    let whiteMs = clock.whiteMs;
    let blackMs = clock.blackMs;

    if (clock.running && clock.turnStartedAt) {
        const turn = room.gameState.turn();
        const elapsed = Math.max(0, now - clock.turnStartedAt);
        const spent = getClockTimeSpent(clock, elapsed);
        if (turn === 'w') whiteMs = Math.max(0, whiteMs - spent);
        if (turn === 'b') blackMs = Math.max(0, blackMs - spent);
    }

    return {
        preset: clock.preset,
        mode: clock.mode,
        baseSeconds: Math.floor(clock.baseMs / 1000),
        bonusSeconds: Math.floor(clock.bonusMs / 1000),
        whiteMs,
        blackMs,
        running: clock.running,
        turn: room.gameState.turn()
    };
}

function emitClockState(roomId) {
    const room = rooms[roomId];
    if (!room) return;
    const snapshot = getClockSnapshot(room);
    if (!snapshot) return;
    io.to(roomId).emit('clockState', snapshot);
}

async function handleTimeout(roomId, loserColor) {
    const room = rooms[roomId];
    if (!room || room.gameOver) return;

    room.gameOver = true;
    if (room.clock) {
        room.clock.running = false;
        clearRoomTimeout(room);
    }
    const winner = loserColor === 'w' ? 'b' : 'w';

    let ratingUpdate = null;
    try {
        ratingUpdate = await applyRatingUpdateForRoom(room, winner);
    } catch (err) {
        console.error('[RATING] Failed to apply timeout rating update:', err);
    }

    emitClockState(roomId);
    io.to(roomId).emit('gameEnd', { reason: 'timeout', winner, ratingUpdate });
}

function scheduleTurnTimeout(roomId) {
    const room = rooms[roomId];
    if (!room || !room.clock || !room.clock.running || room.gameOver) return;

    clearRoomTimeout(room);
    const clock = room.clock;
    const turn = room.gameState.turn();
    const currentMs = turn === 'w' ? clock.whiteMs : clock.blackMs;
    const timeoutAfter = clock.mode === 'delay'
        ? currentMs + clock.bonusMs
        : currentMs;

    clock.timeoutHandle = setTimeout(() => {
        handleTimeout(roomId, turn).catch((err) => {
            console.error('[CLOCK] Timeout handling failed:', err);
        });
    }, Math.max(1, timeoutAfter));
}

function startClockIfReady(roomId) {
    const room = rooms[roomId];
    if (!room || !room.clock || room.gameOver) return;
    if (!room.whitePlayer || !room.blackPlayer) return;
    if (room.clock.running) return;

    room.clock.running = true;
    room.clock.turnStartedAt = Date.now();
    scheduleTurnTimeout(roomId);
    emitClockState(roomId);
}

function applyClockOnSuccessfulMove(room) {
    if (!room || !room.clock || !room.clock.running || !room.clock.turnStartedAt) return false;

    const clock = room.clock;
    const mover = room.gameState.turn(); // turn before move call = side that moved
    const now = Date.now();
    const elapsed = Math.max(0, now - clock.turnStartedAt);
    const spent = getClockTimeSpent(clock, elapsed);

    if (mover === 'w') {
        clock.whiteMs = Math.max(0, clock.whiteMs - spent);
        if (clock.whiteMs <= 0) return true;
        if (clock.mode === 'increment') clock.whiteMs += clock.bonusMs;
    } else {
        clock.blackMs = Math.max(0, clock.blackMs - spent);
        if (clock.blackMs <= 0) return true;
        if (clock.mode === 'increment') clock.blackMs += clock.bonusMs;
    }

    clock.turnStartedAt = now;
    return false;
}

// ============================================
// Socket.io Connection Handler
// ============================================

io.on('connection', (socket) => {
    const socketAuth = getAuthFromSocketHandshake(socket.handshake.headers);
    socket.data.username = socketAuth ? socketAuth.username : null;
    socket.data.userId = socketAuth ? socketAuth.userId : null;
    socket.data.isGuest = socketAuth ? !!socketAuth.isGuest : false;
    console.log(`[CONNECT] Socket ${socket.id} connected as ${socket.data.username || 'guest'}`);

    // ============================================
    // Room/Game Management
    // ============================================

    socket.on('createGame', async (createGamePayload, callback) => {
        if (!socket.data.username) {
            if (callback) callback({ success: false, error: 'Please login or continue as guest first' });
            return;
        }

        const { requestedRoomId, requestedTimeControl } = parseCreateGamePayload(createGamePayload);
        const normalizedTimeControl = normalizeTimeControl(requestedTimeControl);
        const wantsCustomRoomId = typeof requestedRoomId === 'string' && requestedRoomId.trim().length > 0;
        const normalizedRequestedRoomId = wantsCustomRoomId ? requestedRoomId.trim() : null;

        if (wantsCustomRoomId && !isValidRoomId(normalizedRequestedRoomId)) {
            if (callback) callback({ success: false, error: 'Invalid room ID. Use 3-32 chars: letters, numbers, _ or -' });
            return;
        }

        const roomId = normalizedRequestedRoomId || generateRoomId();
        if (rooms[roomId]) {
            if (callback) callback({ success: false, error: 'Room ID already exists. Choose another one.' });
            return;
        }

        const whiteProfile = await getRoomPlayerProfile(
            socket.data.userId,
            socket.data.username,
            socket.data.isGuest
        );

        rooms[roomId] = {
            whitePlayer: socket.id,
            blackPlayer: null,
            whiteUsername: socket.data.username,
            whiteUserId: socket.data.userId,
            whiteIsGuest: !!socket.data.isGuest,
            blackUsername: null,
            blackUserId: null,
            blackIsGuest: false,
            whiteRating: whiteProfile ? whiteProfile.rating : DEFAULT_RATING,
            blackRating: null,
            gameState: new Chess(),
            moveHistory: [],
            timeControl: normalizedTimeControl,
            clock: createClockState(normalizedTimeControl),
            createdAt: Date.now(),
            gameOver: false,
            ratingApplied: false
        };
        playerToRoom[socket.id] = roomId;
        playerRoles[socket.id] = 'w';

        socket.join(roomId);
        console.log(`[GAME] Player ${socket.id} created room ${roomId}`);

        if (callback) {
            callback({
                success: true,
                roomId,
                players: {
                    white: whiteProfile,
                    black: null
                },
                timeControl: normalizedTimeControl,
                clock: getClockSnapshot(rooms[roomId])
            });
        }
        socket.emit('roleAssigned', 'w');
        emitClockState(roomId);
    });

    socket.on('joinGame', async (roomId, callback) => {
        if (!socket.data.username) {
            if (callback) callback({ success: false, error: 'Please login or continue as guest first' });
            return;
        }

        const room = rooms[roomId];
        if (!room) {
            if (callback) callback({ success: false, error: 'Room not found' });
            return;
        }

        // Assign player as black or spectator
        let role = 'spectator';
        if (!room.blackPlayer) {
            room.blackPlayer = socket.id;
            role = 'b';
            room.blackUsername = socket.data.username;
            room.blackUserId = socket.data.userId;
            room.blackIsGuest = !!socket.data.isGuest;
            const blackProfile = await getRoomPlayerProfile(
                socket.data.userId,
                socket.data.username,
                socket.data.isGuest
            );
            room.blackRating = blackProfile ? blackProfile.rating : DEFAULT_RATING;
            if (!isRoomRated(room)) {
                room.whiteRating = 'Unrated';
                room.blackRating = 'Unrated';
            }
        }

        playerToRoom[socket.id] = roomId;
        playerRoles[socket.id] = role;
        socket.join(roomId);

        console.log(`[GAME] Player ${socket.id} joined room ${roomId} as ${role}`);

        // Send board state to joining player
        socket.emit('roleAssigned', role);
        socket.emit('boardState', room.gameState.fen());
        socket.emit('moveHistory', room.moveHistory);
        emitClockState(roomId);

        // Notify other players
        io.to(roomId).emit('playerJoined', {
            role,
            players: {
                white: {
                    username: room.whiteUsername,
                    rating: room.whiteRating
                },
                black: room.blackUsername ? {
                    username: room.blackUsername,
                    rating: room.blackRating
                } : null
            },
            playersInRoom: {
                whiteSocketId: room.whitePlayer,
                blackSocketId: room.blackPlayer,
                spectatorCount: Math.max(0, Object.keys(io.sockets.adapter.rooms.get(roomId) || {}).length - (room.blackPlayer ? 2 : 1))
            }
        });

        if (callback) {
            callback({
                success: true,
                players: {
                    white: {
                        username: room.whiteUsername,
                        rating: room.whiteRating
                    },
                    black: room.blackUsername ? {
                        username: room.blackUsername,
                        rating: room.blackRating
                    } : null
                },
                timeControl: room.timeControl,
                clock: getClockSnapshot(room)
            });
        }
        startClockIfReady(roomId);
    });

    socket.on('listRooms', (callback) => {
        const roomList = Object.keys(rooms).map((rid) => ({
            roomId: rid,
            hasBlack: !!rooms[rid].blackPlayer,
            moveCount: rooms[rid].moveHistory.length,
            createdAt: rooms[rid].createdAt
        }));
        if (callback) callback(roomList);
    });

    socket.on('requestBoard', () => {
        const roomId = playerToRoom[socket.id];
        if (roomId && rooms[roomId]) {
            socket.emit('boardState', rooms[roomId].gameState.fen());
            socket.emit('moveHistory', rooms[roomId].moveHistory);
            emitClockState(roomId);
        }
    });

    // ============================================
    // Move Handling
    // ============================================

    socket.on('move', async (moveData, callback) => {
        const roomId = playerToRoom[socket.id];
        const room = rooms[roomId];

        if (!room) {
            if (callback) callback({ success: false, error: 'Not in a game' });
            return;
        }
        if (room.gameOver) {
            if (callback) callback({ success: false, error: 'Game already ended' });
            return;
        }

        const playerRole = playerRoles[socket.id];
        const currentTurn = room.gameState.turn();

        // Authorization: only active players can move
        if (playerRole !== currentTurn) {
            if (callback) callback({ success: false, error: 'Not your turn' });
            console.log(`[MOVE] Unauthorized move attempt from ${socket.id} (role ${playerRole}, turn ${currentTurn})`);
            return;
        }

        // Validate and execute move
        const move = room.gameState.move(moveData, { sloppy: true });
        if (!move) {
            if (callback) callback({ success: false, error: 'Illegal move' });
            console.log(`[MOVE] Illegal move from ${socket.id}: ${JSON.stringify(moveData)}`);
            return;
        }

        const timedOutOnMove = applyClockOnSuccessfulMove(room);
        if (timedOutOnMove) {
            await handleTimeout(roomId, playerRole);
            if (callback) callback({ success: false, error: 'Time out' });
            return;
        }
        scheduleTurnTimeout(roomId);
        emitClockState(roomId);

        // Store move history
        room.moveHistory.push(move);
        console.log(`[MOVE] Valid move in room ${roomId}: ${move.san}`);

        // Broadcast updated board state to everyone in the room
        io.to(roomId).emit('boardState', room.gameState.fen());
        
        // Send move to opponent player only
        const opponent = playerRole === 'w' ? room.blackPlayer : room.whitePlayer;
        if (opponent) {
            const opponentSocket = io.sockets.sockets.get(opponent);
            if (opponentSocket) {
                opponentSocket.emit('opponentMove', move);
            }
        }

        // Check for game end
        if (room.gameState.isCheckmate()) {
            // After move, turn() is the LOSER, so winner is the opposite
            const loser = room.gameState.turn();
            const winner = loser === 'w' ? 'b' : 'w';
            room.gameOver = true;
            if (room.clock) {
                room.clock.running = false;
                clearRoomTimeout(room);
            }
            let ratingUpdate = null;
            try {
                ratingUpdate = await applyRatingUpdateForRoom(room, winner);
            } catch (err) {
                console.error('[RATING] Failed to apply checkmate rating update:', err);
            }
            emitClockState(roomId);
            io.to(roomId).emit('gameEnd', { reason: 'checkmate', winner, ratingUpdate });
            console.log(`[GAME] Checkmate in room ${roomId}, winner: ${winner}`);
        } else if (room.gameState.isStalemate()) {
            room.gameOver = true;
            if (room.clock) {
                room.clock.running = false;
                clearRoomTimeout(room);
            }
            let ratingUpdate = null;
            try {
                ratingUpdate = await applyRatingUpdateForRoom(room, 'draw');
            } catch (err) {
                console.error('[RATING] Failed to apply stalemate rating update:', err);
            }
            emitClockState(roomId);
            io.to(roomId).emit('gameEnd', { reason: 'stalemate', ratingUpdate });
            console.log(`[GAME] Stalemate in room ${roomId}`);
        } else if (typeof room.gameState.isInsufficientMaterial === 'function' && room.gameState.isInsufficientMaterial()) {
            room.gameOver = true;
            if (room.clock) {
                room.clock.running = false;
                clearRoomTimeout(room);
            }
            let ratingUpdate = null;
            try {
                ratingUpdate = await applyRatingUpdateForRoom(room, 'draw');
            } catch (err) {
                console.error('[RATING] Failed to apply insufficient-material rating update:', err);
            }
            emitClockState(roomId);
            io.to(roomId).emit('gameEnd', { reason: 'insufficient_material', ratingUpdate });
        } else if (isFiftyMoveDraw(room.gameState)) {
            room.gameOver = true;
            if (room.clock) {
                room.clock.running = false;
                clearRoomTimeout(room);
            }
            let ratingUpdate = null;
            try {
                ratingUpdate = await applyRatingUpdateForRoom(room, 'draw');
            } catch (err) {
                console.error('[RATING] Failed to apply fifty-move rating update:', err);
            }
            emitClockState(roomId);
            io.to(roomId).emit('gameEnd', { reason: 'fifty_move_rule', ratingUpdate });
        } else if (room.gameState.isThreefoldRepetition()) {
            room.gameOver = true;
            if (room.clock) {
                room.clock.running = false;
                clearRoomTimeout(room);
            }
            let ratingUpdate = null;
            try {
                ratingUpdate = await applyRatingUpdateForRoom(room, 'draw');
            } catch (err) {
                console.error('[RATING] Failed to apply repetition rating update:', err);
            }
            emitClockState(roomId);
            io.to(roomId).emit('gameEnd', { reason: 'threefold_repetition', ratingUpdate });
        }

        if (callback) callback({ success: true, move });
    });

    socket.on('resignGame', () => {
        const roomId = playerToRoom[socket.id];
        if (roomId && rooms[roomId]) {
            if (rooms[roomId].gameOver) return;
            const role = playerRoles[socket.id];
            const winner = role === 'w' ? 'b' : 'w';
            rooms[roomId].gameOver = true;
            if (rooms[roomId].clock) {
                rooms[roomId].clock.running = false;
                clearRoomTimeout(rooms[roomId]);
            }
            applyRatingUpdateForRoom(rooms[roomId], winner).then((ratingUpdate) => {
                emitClockState(roomId);
                io.to(roomId).emit('gameEnd', { reason: 'resign', winner, ratingUpdate });
                console.log(`[GAME] Player ${socket.id} resigned from room ${roomId}`);
            }).catch((err) => {
                console.error('[RATING] Failed to apply resign rating update:', err);
                io.to(roomId).emit('gameEnd', { reason: 'resign', winner });
            });
        }
    });

    socket.on('offerDraw', () => {
        const roomId = playerToRoom[socket.id];
        if (roomId && rooms[roomId]) {
            const opponent = playerRoles[socket.id] === 'w' ? rooms[roomId].blackPlayer : rooms[roomId].whitePlayer;
            if (opponent) {
                io.to(opponent).emit('drawOffered', { from: socket.id });
                console.log(`[GAME] Draw offer in room ${roomId} from ${socket.id}`);
            }
        }
    });

    socket.on('acceptDraw', () => {
        const roomId = playerToRoom[socket.id];
        if (roomId && rooms[roomId]) {
            if (rooms[roomId].gameOver) return;
            rooms[roomId].gameOver = true;
            if (rooms[roomId].clock) {
                rooms[roomId].clock.running = false;
                clearRoomTimeout(rooms[roomId]);
            }
            applyRatingUpdateForRoom(rooms[roomId], 'draw').then((ratingUpdate) => {
                emitClockState(roomId);
                io.to(roomId).emit('gameEnd', { reason: 'draw', ratingUpdate });
                console.log(`[GAME] Draw accepted in room ${roomId}`);
            }).catch((err) => {
                console.error('[RATING] Failed to apply draw rating update:', err);
                io.to(roomId).emit('gameEnd', { reason: 'draw' });
            });
        }
    });

    // ============================================
    // Disconnection & Cleanup
    // ============================================

    socket.on('disconnect', () => {
        const roomId = playerToRoom[socket.id];
        const role = playerRoles[socket.id];

        console.log(`[DISCONNECT] Socket ${socket.id} disconnected from room ${roomId}`);

        if (roomId && rooms[roomId]) {
            const room = rooms[roomId];

            // If a player disconnects, notify others and optionally end game
            if (socket.id === room.whitePlayer) {
                io.to(roomId).emit('playerLeft', { role: 'w' });
                room.whitePlayer = null;
            } else if (socket.id === room.blackPlayer) {
                io.to(roomId).emit('playerLeft', { role: 'b' });
                room.blackPlayer = null;
            }
            if (room.clock) {
                room.clock.running = false;
                clearRoomTimeout(room);
                emitClockState(roomId);
            }

            // Clean up empty rooms after a delay
            if (!room.whitePlayer && !room.blackPlayer) {
                setTimeout(() => {
                    if (rooms[roomId] && !room.whitePlayer && !room.blackPlayer) {
                        delete rooms[roomId];
                        console.log(`[CLEANUP] Deleted empty room ${roomId}`);
                    }
                }, 5 * 60 * 1000); // 5 minutes
            }
        }

        delete playerToRoom[socket.id];
        delete playerRoles[socket.id];
    });

    // ============================================
    // Debug / Admin
    // ============================================

    socket.on('getGameState', (callback) => {
        const roomId = playerToRoom[socket.id];
        if (roomId && rooms[roomId]) {
            callback({
                fen: rooms[roomId].gameState.fen(),
                pgn: rooms[roomId].gameState.pgn(),
                moveHistory: rooms[roomId].moveHistory,
                isCheckmate: rooms[roomId].gameState.isCheckmate(),
                isStalemate: rooms[roomId].gameState.isStalemate(),
                isCheck: rooms[roomId].gameState.isCheck(),
                turn: rooms[roomId].gameState.turn()
            });
        }
    });
});

setInterval(() => {
    Object.keys(rooms).forEach((roomId) => {
        const room = rooms[roomId];
        if (!room || !room.clock || room.gameOver) return;
        if (!room.clock.running) return;
        emitClockState(roomId);
    });
}, 1000);

// ============================================
// Server Startup
// ============================================

const START_PORT = parseInt(process.env.PORT, 10) || 3000;
const MAX_RETRIES = 10;

function attemptListen(port, retriesLeft) {
    server.once('error', (err) => {
        if (err.code === 'EADDRINUSE') {
            console.error(`Port ${port} already in use.`);
            if (retriesLeft > 0) {
                const nextPort = port + 1;
                console.log(`Trying port ${nextPort}...`);
                attemptListen(nextPort, retriesLeft - 1);
            } else {
                console.error('No available ports found. Exiting.');
                process.exit(1);
            }
        } else {
            throw err;
        }
    });

    server.once('listening', () => {
        const addr = server.address();
        const bindPort = typeof addr === 'string' ? addr : addr.port;
        console.log(`Server is running on port ${bindPort}`);
    });

    server.listen(port);
}

async function startServer() {
    try {
        await connectMongo();
    } catch (err) {
        console.error('[DB] Failed to connect to MongoDB:', err.message);
        console.warn('[DB] Continuing without database. Guest play will work, login/signup and ratings will be unavailable.');
    }

    attemptListen(START_PORT, MAX_RETRIES);
}

startServer();
