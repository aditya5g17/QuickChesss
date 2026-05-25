import { createNewGame, joinExistingGame, offerDraw, resignGame, runLobbyActionFromQuery, startLocalTwoPlayerGame } from './actions.js';
import { backToCurrentPosition, renderBoard } from './board.js';
import { initializeSocket } from './socket.js';
import { state } from './state.js';
import { applyTimePreset } from './ui.js';

initializeSocket();

if (state.boardElement) {
    renderBoard();
    applyTimePreset();
    runLobbyActionFromQuery();
}

// Expose only button handlers expected by inline HTML attributes.
window.createNewGame = createNewGame;
window.joinExistingGame = joinExistingGame;
window.startLocalTwoPlayerGame = startLocalTwoPlayerGame;
window.offerDraw = offerDraw;
window.resignGame = resignGame;
window.backToCurrentPosition = backToCurrentPosition;
window.applyTimePreset = applyTimePreset;
