import { renderBoard } from './board.js';
import { state } from './state.js';
import { renderClockState, showUiMessage, updateGameInfo, updateTimeControlMeta } from './ui.js';

export function initializeSocket() {
    if (typeof io === 'undefined') {
        console.error('socket.io client library not loaded. Include socket.io script before this script.');
        return null;
    }
    const socket = io();
    state.socket = socket;

    socket.on('connect', () => {
        console.log('[CLIENT] Connected to server:', socket.id);
    });
    socket.on('connect_error', (err) => {
        console.error('[CLIENT] Connection error:', err);
    });
    socket.on('disconnect', () => {
        console.log('[CLIENT] Disconnected from server');
    });

    socket.on('roleAssigned', (role) => {
        state.playerRole = role === 'spectator' ? null : role;
        state.gameStarted = true;
        renderBoard();
    });

    socket.on('boardState', (fen) => {
        try {
            state.chess.load(fen);
            if (state.gameStarted) renderBoard();
        } catch (e) {
            console.error('[CLIENT] Failed to load board FEN:', e);
        }
    });

    socket.on('moveHistory', (moves) => {
        state.moveHistorySAN = moves.map((m) => m.san || m);
        renderBoard();
    });

    socket.on('opponentMove', (move) => {
        const moveResult = state.chess.move({ from: move.from, to: move.to, promotion: move.promotion }, { sloppy: true });
        if (!moveResult) return;
        state.lastMoveFrom = move.from;
        state.lastMoveTo = move.to;
        if (moveResult.san) state.moveHistorySAN.push(moveResult.san);
        state.viewAtMoveIndex = null;
        const backBtn = document.getElementById('backToLiveBtn');
        if (backBtn) backBtn.style.display = 'none';
        renderBoard();
    });

    socket.on('playerJoined', (data) => {
        if (data && data.players) {
            state.playerProfiles.white = data.players.white || state.playerProfiles.white;
            state.playerProfiles.black = data.players.black || state.playerProfiles.black;
        }
        updateGameInfo();
    });

    socket.on('playerLeft', (data) => {
        showUiMessage(`${data.role === 'w' ? 'White' : 'Black'} player disconnected.`, 'error', 5000);
    });

    socket.on('gameEnd', (data) => {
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
        let message = `Game ended: ${reasonLabels[data.reason] || data.reason}`;
        if (data.winner) message += ` - Winner: ${data.winner === 'w' ? 'White' : 'Black'}`;
        if (data.ratingUpdate) {
            const white = data.ratingUpdate.white;
            const black = data.ratingUpdate.black;
            if (white && black) {
                state.playerProfiles.white = { ...(state.playerProfiles.white || {}), username: white.username, rating: white.newRating };
                state.playerProfiles.black = { ...(state.playerProfiles.black || {}), username: black.username, rating: black.newRating };
                message += `\n${white.username}: ${white.oldRating} -> ${white.newRating} (${white.delta >= 0 ? '+' : ''}${white.delta})`;
                message += `\n${black.username}: ${black.oldRating} -> ${black.newRating} (${black.delta >= 0 ? '+' : ''}${black.delta})`;
            }
        }
        showUiMessage(message, 'info', 9000);
        updateGameInfo();
    });

    socket.on('clockState', (data) => {
        state.clockState = data;
        if (data) updateTimeControlMeta(data);
        renderClockState();
    });

    socket.on('drawOffered', () => {
        if (confirm('Opponent offered a draw. Do you accept?')) {
            socket.emit('acceptDraw');
        }
    });

    return socket;
}
