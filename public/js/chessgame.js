let socket = null;
let gameStarted = false;
let currentRoomId = null;

if (typeof io !== "undefined") {
    socket = io();
    socket.on('connect', function() {
        console.log('[CLIENT] Connected to server:', socket.id);
    });
    socket.on('connect_error', function(err) {
        console.error('[CLIENT] Connection error:', err);
    });
    socket.on('disconnect', function() {
        console.log('[CLIENT] Disconnected from server');
    });
} else {
    console.error('socket.io client library not loaded. Include socket.io script before this script.');
}

// ============================================
// Game Creation & Joining
// ============================================

function createNewGame() {
    const roomIdInputEl = document.getElementById('roomIdInput');
    const requestedRoomId = roomIdInputEl ? roomIdInputEl.value.trim() : '';
    const timeControl = getCreateTimeControlPayload();

    if (!socket) {
        showUiMessage('Not connected to server.', 'error');
        return;
    }
    socket.emit('createGame', { roomId: requestedRoomId, timeControl }, (response) => {
        if (response && response.success && response.roomId) {
            currentRoomId = response.roomId;
            if (response.players) {
                playerProfiles.white = response.players.white || null;
                playerProfiles.black = response.players.black || null;
            }
            if (response.clock) {
                clockState = response.clock;
                renderClockState();
            }
            if (response.timeControl) {
                updateTimeControlMeta(response.timeControl);
            }
            moveHistorySAN = [];
            console.log('[CLIENT] Game created, room:', currentRoomId);
            document.getElementById('roomIdDisplay').textContent = currentRoomId;
            document.getElementById('gameSetup').style.display = 'none';
            document.getElementById('gameStatus').style.display = 'block';
            document.getElementById('gameControls').style.display = 'flex';
            gameStarted = true;
        } else {
            const errorMessage = response && response.error ? response.error : 'Failed to create game. Please try again.';
            console.error('[CLIENT] Failed to create game:', response);
            showUiMessage(errorMessage, 'error');
        }
    });
}

function joinExistingGame() {
    const roomId = document.getElementById('roomIdInput').value.trim();
    if (!roomId) {
        showUiMessage('Please enter a room ID.', 'error');
        return;
    }
    if (!socket) {
        showUiMessage('Not connected to server.', 'error');
        return;
    }
    socket.emit('joinGame', roomId, (response) => {
        if (response.success) {
            currentRoomId = roomId;
            if (response.players) {
                playerProfiles.white = response.players.white || null;
                playerProfiles.black = response.players.black || null;
            }
            if (response.clock) {
                clockState = response.clock;
                renderClockState();
            }
            if (response.timeControl) {
                updateTimeControlMeta(response.timeControl);
            }
            moveHistorySAN = [];
            console.log('[CLIENT] Joined game, room:', currentRoomId);
            document.getElementById('roomIdDisplay').textContent = currentRoomId;
            document.getElementById('gameSetup').style.display = 'none';
            document.getElementById('gameStatus').style.display = 'block';
            document.getElementById('gameControls').style.display = 'flex';
            gameStarted = true;
        } else {
            showUiMessage('Failed to join: ' + response.error, 'error');
        }
    });
}

const chess = new Chess();
const boardElement = document.querySelector("#chessboard");

let draggedFrom = null;
let playerRole = null; // 'w' or 'b' or null for spectator
let lastMoveFrom = null;
let lastMoveTo = null;
let currentHighlightedSquares = [];
let moveHistorySAN = []; // SAN strings for display
let viewAtMoveIndex = null; // null = live, 0,1,2... = viewing that position (after N moves)
let playerProfiles = { white: null, black: null };
let clockState = null;
let uiMessageTimer = null;

const files = ['a','b','c','d','e','f','g','h'];

function getBoardAtMoveIndex(n) {
    if (n === null || n < 0 || n > moveHistorySAN.length) return null;
    if (n === moveHistorySAN.length) return chess.board();
    const temp = new Chess();
    for (let i = 0; i < n && i < moveHistorySAN.length; i++) {
        const san = typeof moveHistorySAN[i] === 'string' ? moveHistorySAN[i] : (moveHistorySAN[i].san || moveHistorySAN[i]);
        temp.move(san);
    }
    return temp.board();
}

// ============================================
// Utility Functions
// ============================================

function squareNameFromCoords(rowIndex, colIndex) {
    const rank = 8 - rowIndex;
    const file = files[colIndex];
    return `${file}${rank}`;
}

function getLegalMovesForSquare(squareName) {
    const moves = chess.moves({ square: squareName, verbose: true });
    return moves.map(m => m.to);
}

function showUiMessage(text, type = 'info', timeoutMs = 3500) {
    const el = document.getElementById('uiMessage');
    if (!el) return;
    el.textContent = text;
    el.className = `ui-message ${type}`;
    if (uiMessageTimer) {
        clearTimeout(uiMessageTimer);
        uiMessageTimer = null;
    }
    if (timeoutMs > 0) {
        uiMessageTimer = setTimeout(() => {
            el.className = 'ui-message';
            el.textContent = '';
        }, timeoutMs);
    }
}

function getPromotionChoice(from, to) {
    const piece = chess.get(from);
    if (!piece || piece.type !== 'p') return null;
    const targetRank = to[1];
    const isPromotion = (piece.color === 'w' && targetRank === '8') || (piece.color === 'b' && targetRank === '1');
    if (!isPromotion) return null;

    const input = prompt('Promote pawn to (q, r, b, n):', 'q');
    if (!input) return 'q';
    const normalized = input.trim().toLowerCase();
    if (['q', 'r', 'b', 'n'].includes(normalized)) return normalized;
    showUiMessage('Invalid promotion piece. Using Queen by default.', 'info', 2500);
    return 'q';
}

function clearHighlights() {
    currentHighlightedSquares.forEach(sq => {
        const el = boardElement.querySelector(`[data-square="${sq}"]`);
        if (el) el.classList.remove('legal-move');
    });
    currentHighlightedSquares = [];
}

function highlightLegalMoves(squareName) {
    clearHighlights();
    const legalMoves = getLegalMovesForSquare(squareName);
    legalMoves.forEach(sq => {
        const el = boardElement.querySelector(`[data-square="${sq}"]`);
        if (el) {
            el.classList.add('legal-move');
            if (el.querySelector('.chess-piece')) {
                el.classList.add('has-piece');
            }
        }
    });
    currentHighlightedSquares = legalMoves;
}

function updateTurnIndicator() {
    const turnIndicator = document.getElementById('turnIndicator');
    if (!turnIndicator) return;
    
    if (viewAtMoveIndex !== null) {
        turnIndicator.className = 'turn-indicator';
        turnIndicator.innerHTML = `<span style="font-size:12px">Viewing move ${viewAtMoveIndex} of ${moveHistorySAN.length}</span>`;
        return;
    }
    
    const currentTurn = chess.turn();
    const isWhite = currentTurn === 'w';
    
    turnIndicator.className = `turn-indicator ${isWhite ? 'white' : 'black'}`;
    turnIndicator.innerHTML = `
        <span class="turn-piece">${isWhite ? '⚪' : '⚫'}</span>
        <span>${isWhite ? "White's Turn" : "Black's Turn"}</span>
    `;
}

function updateGameInfo() {
    const statusEl = document.getElementById('gameStatusText');
    const roleEl = document.getElementById('playerRole');
    
    if (!statusEl || !roleEl) return;
    
    let status = 'Game in progress';
    if (chess.in_checkmate()) status = 'Checkmate!';
    else if (chess.in_stalemate()) status = 'Stalemate';
    else if (typeof chess.insufficient_material === 'function' && chess.insufficient_material()) status = 'Draw: insufficient material';
    else if (typeof chess.in_threefold_repetition === 'function' && chess.in_threefold_repetition()) status = 'Draw: threefold repetition';
    else if (typeof chess.in_draw === 'function' && chess.in_draw()) status = 'Draw';
    else if (chess.in_check()) status = chess.turn() === 'w' ? 'White in check!' : 'Black in check!';
    
    statusEl.textContent = status;
    
    const roleText = playerRole === 'w' ? 'White' : playerRole === 'b' ? 'Black' : 'Spectator';
    roleEl.textContent = roleText;

    const whiteMetaEl = document.getElementById('whitePlayerMeta');
    const blackMetaEl = document.getElementById('blackPlayerMeta');
    if (whiteMetaEl) {
        whiteMetaEl.textContent = playerProfiles.white
            ? `${playerProfiles.white.username} (${playerProfiles.white.rating})`
            : 'Waiting...';
    }
    if (blackMetaEl) {
        blackMetaEl.textContent = playerProfiles.black
            ? `${playerProfiles.black.username} (${playerProfiles.black.rating})`
            : 'Waiting...';
    }
}

function formatClock(ms) {
    const safeMs = Math.max(0, Number(ms) || 0);
    const totalSec = Math.floor(safeMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

function renderClockState() {
    const whiteClockEl = document.getElementById('whiteClock');
    const blackClockEl = document.getElementById('blackClock');
    if (!whiteClockEl || !blackClockEl || !clockState) return;
    whiteClockEl.textContent = formatClock(clockState.whiteMs);
    blackClockEl.textContent = formatClock(clockState.blackMs);
}

function updateTimeControlMeta(tc) {
    const el = document.getElementById('timeControlMeta');
    if (!el || !tc) return;
    const modeLabel = tc.mode === 'delay' ? 'delay' : 'inc';
    const baseSeconds = Number(tc.baseSeconds) || 0;
    const bonusSeconds = Number(tc.bonusSeconds) || 0;
    const baseMinutes = Math.floor(baseSeconds / 60);
    el.textContent = `${baseMinutes}+${bonusSeconds} ${modeLabel}`;
}

function applyTimePreset() {
    const presetEl = document.getElementById('timePreset');
    const baseEl = document.getElementById('baseMinutesInput');
    const bonusEl = document.getElementById('bonusSecondsInput');
    if (!presetEl || !baseEl || !bonusEl) return;

    if (presetEl.value === 'bullet') {
        baseEl.value = 1;
        bonusEl.value = 0;
    } else if (presetEl.value === 'blitz') {
        baseEl.value = 5;
        bonusEl.value = 0;
    } else if (presetEl.value === 'rapid') {
        baseEl.value = 10;
        bonusEl.value = 0;
    }
}

function getCreateTimeControlPayload() {
    const presetEl = document.getElementById('timePreset');
    const modeEl = document.getElementById('timeMode');
    const baseEl = document.getElementById('baseMinutesInput');
    const bonusEl = document.getElementById('bonusSecondsInput');

    const baseMinutes = baseEl ? parseInt(baseEl.value, 10) : 5;
    const bonusSeconds = bonusEl ? parseInt(bonusEl.value, 10) : 0;

    return {
        preset: presetEl ? presetEl.value : 'blitz',
        mode: modeEl ? modeEl.value : 'increment',
        baseSeconds: (Number.isFinite(baseMinutes) ? baseMinutes : 5) * 60,
        bonusSeconds: Number.isFinite(bonusSeconds) ? bonusSeconds : 0
    };
}

function updateMoveHistory() {
    const moveListEl = document.getElementById('moveList');
    if (!moveListEl) return;
    
    const history = moveHistorySAN.length ? moveHistorySAN : chess.history();
    if (history.length === 0) {
        moveListEl.innerHTML = '<span style="color:#6b6966">No moves yet</span>';
        return;
    }
    
    // Format: 1. e4 e5  2. Nf3 Nc6  ...
    let html = '';
    let moveNum = 1;
    let isWhite = true;
    
    let moveIdx = 0;
    for (let i = 0; i < history.length; i++) {
        const san = typeof history[i] === 'string' ? history[i] : (history[i].san || history[i]);
        const idx = moveIdx++;
        if (isWhite) {
            html += `<div class="move-row"><span class="move-num">${moveNum}.</span><span class="move-white" data-move-idx="${idx}" title="View position">${san}</span>`;
            isWhite = false;
        } else {
            html += `<span class="move-black" data-move-idx="${idx}" title="View position">${san}</span></div>`;
            isWhite = true;
            moveNum++;
        }
    }
    if (!isWhite) html += '</div>';
    
    moveListEl.innerHTML = html;
    moveListEl.querySelectorAll('.move-white, .move-black').forEach(el => {
        el.style.cursor = 'pointer';
        el.addEventListener('click', () => {
            const idx = parseInt(el.dataset.moveIdx, 10);
            viewAtMoveIndex = idx + 1; // show board AFTER this move
            moveListEl.querySelectorAll('.move-white.active, .move-black.active').forEach(x => x.classList.remove('active'));
            el.classList.add('active');
            document.getElementById('backToLiveBtn').style.display = 'inline-block';
            renderBoard();
        });
    });
    if (viewAtMoveIndex !== null) {
        const activeIdx = viewAtMoveIndex - 1;
        const active = moveListEl.querySelector(`[data-move-idx="${activeIdx}"]`);
        if (active) active.classList.add('active');
        const backBtn = document.getElementById('backToLiveBtn');
        if (backBtn) backBtn.style.display = 'inline-block';
    }
    moveListEl.scrollTop = moveListEl.scrollHeight;
}

// ============================================
// Board Rendering
// ============================================

const renderBoard = () => {
    const isViewing = viewAtMoveIndex !== null;
    const board = isViewing ? getBoardAtMoveIndex(viewAtMoveIndex) : chess.board();
    if (!board) return;
    boardElement.innerHTML = "";
    
    const flip = (playerRole === 'b');
    
    for (let displayRow = 0; displayRow < 8; displayRow++) {
        // Calculate which actual board row to render
        const boardRow = flip ? 7 - displayRow : displayRow;
        
        for (let displayCol = 0; displayCol < 8; displayCol++) {
            // Calculate which actual board column to render
            const boardCol = flip ? 7 - displayCol : displayCol;
            
            const piece = board[boardRow][boardCol];
            
            // Calculate square name based on actual board position (not display position)
            // rank = 8 - boardRow, file = files[boardCol]
            const rank = 8 - boardRow;
            const file = files[boardCol];
            const sqName = `${file}${rank}`;
            
            const squareDiv = document.createElement('div');
            
            // Use display position (row + col) for checkerboard pattern
            const isLight = (displayRow + displayCol) % 2 === 0;
            squareDiv.className = `chess-square ${isLight ? 'light' : 'dark'}`;
            
            // Highlight last move (only when viewing live)
            if (!isViewing && (sqName === lastMoveFrom || sqName === lastMoveTo) && lastMoveFrom && lastMoveTo) {
                squareDiv.classList.add('last-move');
            }
            
            squareDiv.dataset.square = sqName;
            
            // Drop handler (disable when viewing)
            if (!isViewing) {
                squareDiv.addEventListener('dragover', (e) => e.preventDefault());
                squareDiv.addEventListener('drop', (e) => {
                    e.preventDefault();
                    const from = e.dataTransfer.getData('text/plain');
                    const to = squareDiv.dataset.square;
                    attemptLocalMove(from, to);
                });
            }
            
            if (piece) {
                const pieceSpan = document.createElement('span');
                pieceSpan.className = 'chess-piece';
                pieceSpan.textContent = getPieceUnicode(piece);
                
                const isPlayersPiece = !isViewing && (playerRole && piece.color === playerRole);
                const isPlayersTurn = !isViewing && (playerRole && chess.turn() === playerRole);
                
                if (isPlayersPiece && isPlayersTurn) {
                    pieceSpan.draggable = true;
                    
                    pieceSpan.addEventListener('dragstart', (e) => {
                        e.dataTransfer.setData('text/plain', sqName);
                        draggedFrom = sqName;
                        highlightLegalMoves(sqName);
                    });
                    
                    pieceSpan.addEventListener('mouseenter', () => {
                        if (isPlayersTurn && !draggedFrom) {
                            highlightLegalMoves(sqName);
                        }
                    });
                }
                
                pieceSpan.addEventListener('dragend', () => {
                    draggedFrom = null;
                    clearHighlights();
                });
                
                pieceSpan.addEventListener('mouseleave', () => {
                    if (!draggedFrom) {
                        clearHighlights();
                    }
                });
                
                squareDiv.appendChild(pieceSpan);
            }
            
            boardElement.appendChild(squareDiv);
        }
    }
    
    updateTurnIndicator();
    updateGameInfo();
    updateMoveHistory();
};

function attemptLocalMove(from, to) {
    if (playerRole && chess.turn() !== playerRole) {
        console.warn('[CLIENT] Not your turn');
        return;
    }
    
    const promotion = getPromotionChoice(from, to);
    const move = promotion ? { from, to, promotion } : { from, to };
    const result = chess.move(move, { sloppy: true });
    
    if (!result) {
        console.warn('[CLIENT] Illegal move:', move);
        showUiMessage('Illegal move.', 'error');
        return;
    }
    
    lastMoveFrom = from;
    lastMoveTo = to;
    if (result.san) moveHistorySAN.push(result.san);
    viewAtMoveIndex = null;
    const backBtn = document.getElementById('backToLiveBtn');
    if (backBtn) backBtn.style.display = 'none';
    clearHighlights();
    renderBoard();
    
    if (socket) {
        socket.emit('move', move, (response) => {
            if (response && !response.success) {
                console.error('[CLIENT] Server rejected move:', response.error);
                chess.undo();
                moveHistorySAN.pop();
                renderBoard();
                showUiMessage(response.error || 'Move rejected by server.', 'error');
            }
        });
    }
}

function getPieceUnicode(piece) {
    if (!piece) return '';
    const base = {
        p: 0x265F,
        r: 0x265C,
        n: 0x265E,
        b: 0x265D,
        q: 0x265B,
        k: 0x265A
    };
    const blackCode = base[piece.type];
    if (!blackCode) return '';
    const codePoint = piece.color === 'w' ? blackCode - 6 : blackCode;
    return String.fromCharCode(codePoint);
}

// ============================================
// Public Functions for HTML Buttons
// ============================================

function offerDraw() {
    if (socket) {
        socket.emit('offerDraw');
        showUiMessage('Draw offer sent to opponent.', 'info');
    }
}

function backToCurrentPosition() {
    viewAtMoveIndex = null;
    const btn = document.getElementById('backToLiveBtn');
    if (btn) btn.style.display = 'none';
    document.querySelectorAll('.move-white.active, .move-black.active').forEach(x => x.classList.remove('active'));
    renderBoard();
}

function resignGame() {
    if (confirm('Are you sure you want to resign?')) {
        if (socket) {
            socket.emit('resignGame');
        }
    }
}

// Initial render on page load (blank/starting board before create/join)
if (boardElement) {
    renderBoard();
    applyTimePreset();
}

// ============================================
// Socket.io Event Handlers
// ============================================

if (socket) {
    socket.on('roleAssigned', (role) => {
        playerRole = role === 'spectator' ? null : role;
        console.log('[CLIENT] Role assigned:', role, 'Player:', playerRole, 'Color:', role);
        gameStarted = true;
        renderBoard();
    });
    
    socket.on('boardState', (fen) => {
        try {
            chess.load(fen);
            console.log('[CLIENT] Board state updated:', fen, 'Current turn:', chess.turn());
            if (gameStarted) {
                renderBoard();
            }
        } catch (e) {
            console.error('[CLIENT] Failed to load board FEN:', e);
        }
    });
    
    socket.on('moveHistory', (moves) => {
        console.log('[CLIENT] Received move history:', moves.length, 'moves');
        moveHistorySAN = moves.map(m => m.san || m);
        updateMoveHistory();
    });
    
    socket.on('opponentMove', (move) => {
        console.log('[CLIENT] Opponent move received:', move.san, 'From:', move.from, 'To:', move.to);
        // Apply the move to local chess instance
        const moveResult = chess.move({ from: move.from, to: move.to, promotion: move.promotion }, { sloppy: true });
        if (moveResult) {
            console.log('[CLIENT] Move applied successfully');
            lastMoveFrom = move.from;
            lastMoveTo = move.to;
            if (moveResult.san) moveHistorySAN.push(moveResult.san);
            viewAtMoveIndex = null;
            const backBtn = document.getElementById('backToLiveBtn');
            if (backBtn) backBtn.style.display = 'none';
            renderBoard();
        } else {
            console.warn('[CLIENT] Failed to apply opponent move');
        }
    });
    
    socket.on('playerJoined', (data) => {
        console.log('[CLIENT] Player joined:', data);
        if (data && data.players) {
            playerProfiles.white = data.players.white || playerProfiles.white;
            playerProfiles.black = data.players.black || playerProfiles.black;
        }
        updateGameInfo();
    });
    
    socket.on('playerLeft', (data) => {
        console.log('[CLIENT] Player left:', data);
        showUiMessage(`${data.role === 'w' ? 'White' : 'Black'} player disconnected.`, 'error', 5000);
    });
    
    socket.on('gameEnd', (data) => {
        console.log('[CLIENT] Game ended:', data);
        const reasonLabels = {
            checkmate: 'Checkmate',
            stalemate: 'Stalemate',
            draw: 'Draw agreed',
            resign: 'Resignation',
            timeout: 'Time out',
            threefold_repetition: 'Threefold repetition',
            fifty_move_rule: 'Fifty-move rule',
            insufficient_material: 'Insufficient material'
        };
        let message = 'Game ended: ' + (reasonLabels[data.reason] || data.reason);
        if (data.winner) {
            message += ` - Winner: ${data.winner === 'w' ? 'White' : 'Black'}`;
        }
        if (data.ratingUpdate) {
            const white = data.ratingUpdate.white;
            const black = data.ratingUpdate.black;
            if (white && black) {
                playerProfiles.white = {
                    ...(playerProfiles.white || {}),
                    username: white.username,
                    rating: white.newRating
                };
                playerProfiles.black = {
                    ...(playerProfiles.black || {}),
                    username: black.username,
                    rating: black.newRating
                };
                message += `\n${white.username}: ${white.oldRating} -> ${white.newRating} (${white.delta >= 0 ? '+' : ''}${white.delta})`;
                message += `\n${black.username}: ${black.oldRating} -> ${black.newRating} (${black.delta >= 0 ? '+' : ''}${black.delta})`;
            }
        }
        showUiMessage(message, 'info', 9000);
        updateGameInfo();
    });

    socket.on('clockState', (data) => {
        clockState = data;
        if (data) {
            updateTimeControlMeta(data);
        }
        renderClockState();
    });
    
    socket.on('drawOffered', (data) => {
        console.log('[CLIENT] Draw offered');
        if (confirm('Opponent offered a draw. Do you accept?')) {
            socket.emit('acceptDraw');
        }
    });
}

