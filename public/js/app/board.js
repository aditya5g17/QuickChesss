import { state } from './state.js';
import { showUiMessage, updateGameInfo, updateMoveHistory, updateTurnIndicator } from './ui.js';

function getBoardAtMoveIndex(n) {
    if (n === null || n < 0 || n > state.moveHistorySAN.length) return null;
    if (n === state.moveHistorySAN.length) return state.chess.board();
    const temp = new Chess();
    for (let i = 0; i < n && i < state.moveHistorySAN.length; i++) {
        const san = typeof state.moveHistorySAN[i] === 'string' ? state.moveHistorySAN[i] : (state.moveHistorySAN[i].san || state.moveHistorySAN[i]);
        temp.move(san);
    }
    return temp.board();
}

function getLegalMovesForSquare(squareName) {
    return state.chess.moves({ square: squareName, verbose: true }).map((m) => m.to);
}

function clearHighlights() {
    state.currentHighlightedSquares.forEach((sq) => {
        const el = state.boardElement.querySelector(`[data-square="${sq}"]`);
        if (el) el.classList.remove('legal-move');
    });
    state.currentHighlightedSquares = [];
}

function highlightLegalMoves(squareName) {
    clearHighlights();
    const legalMoves = getLegalMovesForSquare(squareName);
    legalMoves.forEach((sq) => {
        const el = state.boardElement.querySelector(`[data-square="${sq}"]`);
        if (!el) return;
        el.classList.add('legal-move');
        if (el.querySelector('.chess-piece')) el.classList.add('has-piece');
    });
    state.currentHighlightedSquares = legalMoves;
}

function getPromotionChoice(from, to) {
    const piece = state.chess.get(from);
    if (!piece || piece.type !== 'p') return null;
    const rank = to[1];
    const isPromotion = (piece.color === 'w' && rank === '8') || (piece.color === 'b' && rank === '1');
    if (!isPromotion) return null;
    const input = prompt('Promote pawn to (q, r, b, n):', 'q');
    if (!input) return 'q';
    const normalized = input.trim().toLowerCase();
    if (['q', 'r', 'b', 'n'].includes(normalized)) return normalized;
    showUiMessage('Invalid promotion piece. Using Queen by default.', 'info', 2500);
    return 'q';
}

function getPieceSvg(piece) {
    if (!piece) return '';

    const wrap = (content) => `
        <svg viewBox="0 0 45 45" aria-hidden="true" focusable="false">
            ${content}
        </svg>
    `;

    const body = {
        p: `
            <circle cx="22.5" cy="12" r="6.2" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.8"/>
            <path d="M15 30c0-5 3.1-9.8 7.5-9.8S30 25 30 30v1.4H15z" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.8" stroke-linejoin="round"/>
            <path d="M12 35.5c2.8-2.1 18.2-2.1 21 0" fill="none" stroke="var(--piece-stroke)" stroke-width="1.8" stroke-linecap="round"/>
            <path d="M10.5 38.5h24" fill="none" stroke="var(--piece-stroke)" stroke-width="2" stroke-linecap="round"/>
        `,
        r: `
            <path d="M13 10.5h19v4H13z" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.7"/>
            <path d="M13 10.5h4v-3.8h3v3.8h5v-3.8h3v3.8h4" fill="none" stroke="var(--piece-stroke)" stroke-width="1.7" stroke-linejoin="round"/>
            <path d="M15 14.5h15l-1.3 15.3H16.3z" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.8" stroke-linejoin="round"/>
            <path d="M12.5 33.5c4-1.5 16-1.5 20 0" fill="none" stroke="var(--piece-stroke)" stroke-width="1.7" stroke-linecap="round"/>
            <path d="M10.5 38.5h24" fill="none" stroke="var(--piece-stroke)" stroke-width="2" stroke-linecap="round"/>
        `,
        n: `
            <path d="M31.5 13c-2.1-4.4-6.5-6.2-11.2-5.1l-3.5 8.6c2.9-.4 5.6.2 7.7 1.7-4.1 1.2-7.7 4.9-9.1 10.1h14.8c-.5-3.6-.2-6.8 1-9.8.7-1.8.8-3.8.3-5.5z" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.8" stroke-linejoin="round"/>
            <circle cx="24.5" cy="13.4" r="1.5" fill="var(--piece-stroke)"/>
            <path d="M18 29.5c3.5-1.1 7.1-1.1 10.6 0" fill="none" stroke="var(--piece-accent)" stroke-width="1.4" stroke-linecap="round"/>
            <path d="M13.5 34.5c3.7-1.6 14.3-1.6 18 0" fill="none" stroke="var(--piece-stroke)" stroke-width="1.7" stroke-linecap="round"/>
            <path d="M11.5 38.5h22" fill="none" stroke="var(--piece-stroke)" stroke-width="2" stroke-linecap="round"/>
        `,
        b: `
            <circle cx="22.5" cy="8.8" r="2.7" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.6"/>
            <path d="M22.5 12.3c-4.8 0-7.6 4.4-7.6 9.2 0 2.8 1 4.9 2.6 6.8h10c1.6-1.9 2.6-4 2.6-6.8 0-4.8-2.8-9.2-7.6-9.2z" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.8" stroke-linejoin="round"/>
            <path d="M19.2 18.2l6.6 6.6" fill="none" stroke="var(--piece-accent)" stroke-width="1.5" stroke-linecap="round"/>
            <path d="M13.5 34.5c3.8-1.5 14.2-1.5 18 0" fill="none" stroke="var(--piece-stroke)" stroke-width="1.7" stroke-linecap="round"/>
            <path d="M11 38.5h23" fill="none" stroke="var(--piece-stroke)" stroke-width="2" stroke-linecap="round"/>
        `,
        q: `
            <circle cx="10.5" cy="11" r="2.5" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.4"/>
            <circle cx="17" cy="8.3" r="2.5" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.4"/>
            <circle cx="22.5" cy="6.6" r="2.5" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.4"/>
            <circle cx="28" cy="8.3" r="2.5" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.4"/>
            <circle cx="34.5" cy="11" r="2.5" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.4"/>
            <path d="M12 14.5l3.5 11.7h14L33 14.5l-5.2 4-5.3-6.2-5.3 6.2z" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.7" stroke-linejoin="round"/>
            <path d="M16 28.5h13" fill="none" stroke="var(--piece-accent)" stroke-width="1.5" stroke-linecap="round"/>
            <path d="M12.5 34.5c3.8-1.5 16.2-1.5 20 0" fill="none" stroke="var(--piece-stroke)" stroke-width="1.7" stroke-linecap="round"/>
            <path d="M10.5 38.5h24" fill="none" stroke="var(--piece-stroke)" stroke-width="2" stroke-linecap="round"/>
        `,
        k: `
            <path d="M22.5 5v8" fill="none" stroke="var(--piece-stroke)" stroke-width="2" stroke-linecap="round"/>
            <path d="M18.7 8.8h7.6" fill="none" stroke="var(--piece-stroke)" stroke-width="2" stroke-linecap="round"/>
            <path d="M16.2 15.5h12.6v4.5H16.2z" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.7"/>
            <path d="M17.2 19.8c-2.1 2.5-3.3 5.2-3.3 8.5h17.2c0-3.3-1.2-6-3.3-8.5z" fill="var(--piece-fill)" stroke="var(--piece-stroke)" stroke-width="1.8" stroke-linejoin="round"/>
            <path d="M17.8 23.5h9.4" fill="none" stroke="var(--piece-accent)" stroke-width="1.4" stroke-linecap="round"/>
            <path d="M13 34.5c4-1.5 15-1.5 19 0" fill="none" stroke="var(--piece-stroke)" stroke-width="1.7" stroke-linecap="round"/>
            <path d="M11 38.5h23" fill="none" stroke="var(--piece-stroke)" stroke-width="2" stroke-linecap="round"/>
        `
    };

    return wrap(body[piece.type] || '');
}

function getCheckedKingSquare(boardMatrix) {
    if (!state.chess.in_check()) return null;
    const checkedColor = state.chess.turn(); // side currently in check
    for (let row = 0; row < 8; row++) {
        for (let col = 0; col < 8; col++) {
            const p = boardMatrix[row][col];
            if (p && p.type === 'k' && p.color === checkedColor) {
                const rank = 8 - row;
                const file = state.files[col];
                return `${file}${rank}`;
            }
        }
    }
    return null;
}

export function renderBoard() {
    const isViewing = state.viewAtMoveIndex !== null;
    const board = isViewing ? getBoardAtMoveIndex(state.viewAtMoveIndex) : state.chess.board();
    if (!board || !state.boardElement) return;
    state.boardElement.innerHTML = '';
    const flip = state.gameMode === 'local'
        ? (!isViewing && state.chess.turn() === 'b')
        : state.playerRole === 'b';
    const checkedKingSquare = !isViewing ? getCheckedKingSquare(board) : null;

    for (let displayRow = 0; displayRow < 8; displayRow++) {
        const boardRow = flip ? 7 - displayRow : displayRow;
        for (let displayCol = 0; displayCol < 8; displayCol++) {
            const boardCol = flip ? 7 - displayCol : displayCol;
            const piece = board[boardRow][boardCol];
            const rank = 8 - boardRow;
            const file = state.files[boardCol];
            const sqName = `${file}${rank}`;
            const squareDiv = document.createElement('div');
            const isLight = (displayRow + displayCol) % 2 === 0;
            squareDiv.className = `chess-square ${isLight ? 'light' : 'dark'}`;
            if (!isViewing && (sqName === state.lastMoveFrom || sqName === state.lastMoveTo) && state.lastMoveFrom && state.lastMoveTo) {
                squareDiv.classList.add('last-move');
            }
            if (!isViewing && checkedKingSquare && sqName === checkedKingSquare) {
                squareDiv.classList.add('king-in-check');
            }
            squareDiv.dataset.square = sqName;

            if (!isViewing) {
                squareDiv.addEventListener('dragover', (e) => e.preventDefault());
                squareDiv.addEventListener('drop', (e) => {
                    e.preventDefault();
                    const from = e.dataTransfer.getData('text/plain');
                    attemptLocalMove(from, squareDiv.dataset.square);
                });
            }

            if (piece) {
                const pieceSpan = document.createElement('span');
                pieceSpan.className = `chess-piece piece-${piece.color === 'w' ? 'white' : 'black'} piece-${piece.type}`;
                pieceSpan.innerHTML = getPieceSvg(piece);
                pieceSpan.setAttribute('aria-label', `${piece.color === 'w' ? 'White' : 'Black'} ${piece.type}`);
                const isLocalMode = state.gameMode === 'local';
                const isPlayersPiece = !isViewing && (
                    (isLocalMode && piece.color === state.chess.turn()) ||
                    (state.playerRole && piece.color === state.playerRole)
                );
                const isPlayersTurn = !isViewing && (
                    isLocalMode ||
                    (state.playerRole && state.chess.turn() === state.playerRole)
                );
                if (isPlayersPiece && isPlayersTurn) {
                    pieceSpan.draggable = true;
                    pieceSpan.addEventListener('dragstart', (e) => {
                        e.dataTransfer.setData('text/plain', sqName);
                        state.draggedFrom = sqName;
                        highlightLegalMoves(sqName);
                    });
                    pieceSpan.addEventListener('mouseenter', () => {
                        if (isPlayersTurn && !state.draggedFrom) highlightLegalMoves(sqName);
                    });
                }
                pieceSpan.addEventListener('dragend', () => {
                    state.draggedFrom = null;
                    clearHighlights();
                });
                pieceSpan.addEventListener('mouseleave', () => {
                    if (!state.draggedFrom) clearHighlights();
                });
                squareDiv.appendChild(pieceSpan);
            }
            state.boardElement.appendChild(squareDiv);
        }
    }

    updateTurnIndicator();
    updateGameInfo();
    updateMoveHistory((idx) => {
        state.viewAtMoveIndex = idx + 1;
        const backBtn = document.getElementById('backToLiveBtn');
        if (backBtn) backBtn.style.display = 'inline-block';
        renderBoard();
    });
}

export function attemptLocalMove(from, to) {
    if (state.gameMode === 'local' && state.localGameEnded) {
        showUiMessage('This local game has ended. Start a new local game to continue.', 'info');
        return;
    }
    if (typeof state.chess.game_over === 'function' && state.chess.game_over()) {
        showUiMessage('This game is already over.', 'info');
        return;
    }
    if (state.playerRole && state.chess.turn() !== state.playerRole) {
        return;
    }
    const promotion = getPromotionChoice(from, to);
    const move = promotion ? { from, to, promotion } : { from, to };
    const result = state.chess.move(move, { sloppy: true });
    if (!result) {
        showUiMessage('Illegal move.', 'error');
        return;
    }

    state.lastMoveFrom = from;
    state.lastMoveTo = to;
    if (result.san) state.moveHistorySAN.push(result.san);
    state.viewAtMoveIndex = null;
    const backBtn = document.getElementById('backToLiveBtn');
    if (backBtn) backBtn.style.display = 'none';
    clearHighlights();
    renderBoard();

    if (state.gameMode === 'local') {
        if (typeof state.chess.in_checkmate === 'function' && state.chess.in_checkmate()) {
            const winner = state.chess.turn() === 'w' ? 'Black' : 'White';
            state.localGameEnded = true;
            state.localGameStatus = `Checkmate. ${winner} wins`;
            showUiMessage(`Checkmate. ${winner} wins the local game.`, 'info', 7000);
        } else if (typeof state.chess.in_stalemate === 'function' && state.chess.in_stalemate()) {
            state.localGameEnded = true;
            state.localGameStatus = 'Stalemate';
            showUiMessage('Stalemate. Local game drawn.', 'info', 7000);
        } else if (typeof state.chess.in_draw === 'function' && state.chess.in_draw()) {
            state.localGameEnded = true;
            state.localGameStatus = 'Draw';
            showUiMessage('Draw in local game.', 'info', 7000);
        }
        return;
    }

    if (!state.socket) return;
    state.socket.emit('move', move, (response) => {
        if (response && !response.success) {
            state.chess.undo();
            state.moveHistorySAN.pop();
            renderBoard();
            showUiMessage(response.error || 'Move rejected by server.', 'error');
        }
    });
}

export function backToCurrentPosition() {
    state.viewAtMoveIndex = null;
    const btn = document.getElementById('backToLiveBtn');
    if (btn) btn.style.display = 'none';
    document.querySelectorAll('.move-white.active, .move-black.active').forEach((x) => x.classList.remove('active'));
    renderBoard();
}
