import { state, resetGameViewState, setGameJoined, setLocalTwoPlayerGame } from './state.js';
import { renderBoard } from './board.js';
import { getCreateTimeControlPayload, renderClockState, showUiMessage, updateGameInfo, updateTimeControlMeta } from './ui.js';

export function createNewGame() {
    const roomIdInputEl = document.getElementById('roomIdInput');
    const requestedRoomId = roomIdInputEl ? roomIdInputEl.value.trim() : '';
    const timeControl = getCreateTimeControlPayload();
    if (!state.socket) {
        showUiMessage('Not connected to server.', 'error');
        return;
    }

    state.socket.emit('createGame', { roomId: requestedRoomId, timeControl }, (response) => {
        if (!(response && response.success && response.roomId)) {
            showUiMessage((response && response.error) || 'Failed to create game. Please try again.', 'error');
            return;
        }
        resetGameViewState();
        setGameJoined(response.roomId);
        if (response.players) {
            state.playerProfiles.white = response.players.white || null;
            state.playerProfiles.black = response.players.black || null;
        }
        if (response.clock) {
            state.clockState = response.clock;
            renderClockState();
        }
        if (response.timeControl) updateTimeControlMeta(response.timeControl);
        renderBoard();
    });
}

export function joinExistingGame() {
    const roomIdEl = document.getElementById('roomIdInput');
    const roomId = roomIdEl ? roomIdEl.value.trim() : '';
    if (!roomId) {
        showUiMessage('Please enter a room ID.', 'error');
        return;
    }
    if (!state.socket) {
        showUiMessage('Not connected to server.', 'error');
        return;
    }
    state.socket.emit('joinGame', roomId, (response) => {
        if (!response || !response.success) {
            showUiMessage(`Failed to join: ${response && response.error ? response.error : 'Unknown error'}`, 'error');
            return;
        }
        resetGameViewState();
        setGameJoined(roomId);
        if (response.players) {
            state.playerProfiles.white = response.players.white || null;
            state.playerProfiles.black = response.players.black || null;
        }
        if (response.clock) {
            state.clockState = response.clock;
            renderClockState();
        }
        if (response.timeControl) updateTimeControlMeta(response.timeControl);
        renderBoard();
    });
}

export function offerDraw() {
    if (state.gameMode === 'local') {
        if (confirm('Declare this local game a draw?')) {
            state.localGameEnded = true;
            state.localGameStatus = 'Local game drawn';
            showUiMessage('Local game ended in a draw.', 'info', 5000);
            updateGameInfo();
        }
        return;
    }
    if (state.socket) {
        state.socket.emit('offerDraw');
        showUiMessage('Draw offer sent to opponent.', 'info');
    }
}

export function resignGame() {
    if (!confirm('Are you sure you want to resign?')) return;

    if (state.gameMode === 'local') {
        const winner = state.chess.turn() === 'w' ? 'Black' : 'White';
        state.localGameEnded = true;
        state.localGameStatus = `Local game ended. ${winner} won by resignation`;
        showUiMessage(`Local game ended by resignation. Winner: ${winner}.`, 'info', 6000);
        updateGameInfo();
        return;
    }

    if (state.socket) {
        state.socket.emit('resignGame');
    }
}

export function startLocalTwoPlayerGame() {
    resetGameViewState();
    state.chess.reset();
    setLocalTwoPlayerGame();
    renderClockState();
    updateTimeControlMeta({ baseSeconds: 0, bonusSeconds: 0, mode: 'local' });
    updateGameInfo();
    renderBoard();
    showUiMessage('Local 2-player mode started. The board flips after every move.', 'info', 5000);
}

export function runLobbyActionFromQuery() {
    if (state.autoLobbyActionHandled || typeof window === 'undefined') return;

    const params = new URLSearchParams(window.location.search);
    const mode = params.get('mode');
    const roomId = (params.get('roomId') || '').trim();
    if (mode !== 'create' && mode !== 'join') return;

    const roomIdEl = document.getElementById('roomIdInput');
    if (roomIdEl && roomId) {
        roomIdEl.value = roomId;
    }

    const runAction = () => {
        if (state.autoLobbyActionHandled) return;
        state.autoLobbyActionHandled = true;
        if (mode === 'create') createNewGame();
        if (mode === 'join') joinExistingGame();
        window.history.replaceState({}, document.title, '/game');
    };

    if (!state.socket) return;
    if (state.socket.connected) {
        runAction();
        return;
    }
    state.socket.once('connect', runAction);
}
