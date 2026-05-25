export const state = {
    socket: null,
    gameStarted: false,
    currentRoomId: null,
    gameMode: 'online',
    chess: new Chess(),
    boardElement: document.querySelector('#chessboard'),
    draggedFrom: null,
    playerRole: null,
    lastMoveFrom: null,
    lastMoveTo: null,
    currentHighlightedSquares: [],
    moveHistorySAN: [],
    viewAtMoveIndex: null,
    playerProfiles: { white: null, black: null },
    clockState: null,
    localGameEnded: false,
    localGameStatus: '',
    uiMessageTimer: null,
    autoLobbyActionHandled: false,
    files: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
};

export function resetGameViewState() {
    state.moveHistorySAN = [];
    state.viewAtMoveIndex = null;
    state.lastMoveFrom = null;
    state.lastMoveTo = null;
    state.currentHighlightedSquares = [];
    state.localGameEnded = false;
    state.localGameStatus = '';
}

export function setGameJoined(roomId) {
    state.gameMode = 'online';
    state.currentRoomId = roomId;
    state.gameStarted = true;
    const roomLabel = document.getElementById('roomIdDisplay');
    if (roomLabel) roomLabel.textContent = roomId;
    const setup = document.getElementById('gameSetup');
    const status = document.getElementById('gameStatus');
    const controls = document.getElementById('gameControls');
    if (setup) setup.style.display = 'none';
    if (status) status.style.display = 'block';
    if (controls) controls.style.display = 'flex';
}

export function setLocalTwoPlayerGame() {
    state.gameMode = 'local';
    state.currentRoomId = 'Local board';
    state.gameStarted = true;
    state.playerRole = null;
    state.playerProfiles.white = { username: 'White (Local)', rating: 'Local' };
    state.playerProfiles.black = { username: 'Black (Local)', rating: 'Local' };
    state.clockState = null;
    state.localGameEnded = false;
    state.localGameStatus = '';

    const roomLabel = document.getElementById('roomIdDisplay');
    if (roomLabel) roomLabel.textContent = state.currentRoomId;
    const setup = document.getElementById('gameSetup');
    const status = document.getElementById('gameStatus');
    const controls = document.getElementById('gameControls');
    if (setup) setup.style.display = 'none';
    if (status) status.style.display = 'block';
    if (controls) controls.style.display = 'flex';
}
