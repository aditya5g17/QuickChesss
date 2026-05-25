import { state } from './state.js';

export function showUiMessage(text, type = 'info', timeoutMs = 3500) {
    const el = document.getElementById('uiMessage');
    if (!el) return;
    el.textContent = text;
    el.className = `ui-message ${type}`;
    if (state.uiMessageTimer) {
        clearTimeout(state.uiMessageTimer);
        state.uiMessageTimer = null;
    }
    if (timeoutMs > 0) {
        state.uiMessageTimer = setTimeout(() => {
            el.className = 'ui-message';
            el.textContent = '';
        }, timeoutMs);
    }
}

export function formatClock(ms) {
    const safeMs = Math.max(0, Number(ms) || 0);
    const totalSec = Math.floor(safeMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function renderClockState() {
    const whiteClockEl = document.getElementById('whiteClock');
    const blackClockEl = document.getElementById('blackClock');
    if (!whiteClockEl || !blackClockEl) return;
    if (!state.clockState) {
        whiteClockEl.textContent = '--:--';
        blackClockEl.textContent = '--:--';
        return;
    }
    whiteClockEl.textContent = formatClock(state.clockState.whiteMs);
    blackClockEl.textContent = formatClock(state.clockState.blackMs);
}

export function updateTimeControlMeta(tc) {
    const el = document.getElementById('timeControlMeta');
    if (!el || !tc) return;

    if (tc.mode === 'local') {
        el.textContent = 'Local 2-player';
        return;
    }

    const modeLabel = tc.mode === 'delay' ? 'delay' : 'inc';
    const baseSeconds = Number(tc.baseSeconds) || 0;
    const bonusSeconds = Number(tc.bonusSeconds) || 0;
    const baseMinutes = Math.floor(baseSeconds / 60);
    el.textContent = `${baseMinutes}+${bonusSeconds} ${modeLabel}`;
}

export function applyTimePreset() {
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

export function getCreateTimeControlPayload() {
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

export function updateTurnIndicator() {
    const turnIndicator = document.getElementById('turnIndicator');
    if (!turnIndicator) return;
    if (state.viewAtMoveIndex !== null) {
        turnIndicator.className = 'turn-indicator';
        turnIndicator.innerHTML = `<span style="font-size:12px">Viewing move ${state.viewAtMoveIndex} of ${state.moveHistorySAN.length}</span>`;
        return;
    }

    const currentTurn = state.chess.turn();
    const isWhite = currentTurn === 'w';
    const label = state.gameMode === 'local'
        ? `${isWhite ? 'White' : 'Black'} to move`
        : (isWhite ? "White's Turn" : "Black's Turn");
    turnIndicator.className = `turn-indicator ${isWhite ? 'white' : 'black'}`;
    turnIndicator.innerHTML = `
        <span class="turn-piece">${isWhite ? 'W' : 'B'}</span>
        <span>${label}</span>
    `;
}

export function updateGameInfo() {
    const statusEl = document.getElementById('gameStatusText');
    const roleEl = document.getElementById('playerRole');
    if (!statusEl || !roleEl) return;

    let status = 'Game in progress';
    if (state.gameMode === 'local' && state.localGameEnded && state.localGameStatus) status = state.localGameStatus;
    if (state.chess.in_checkmate()) status = 'Checkmate!';
    else if (state.chess.in_stalemate()) status = 'Stalemate';
    else if (typeof state.chess.insufficient_material === 'function' && state.chess.insufficient_material()) status = 'Draw: insufficient material';
    else if (typeof state.chess.in_threefold_repetition === 'function' && state.chess.in_threefold_repetition()) status = 'Draw: threefold repetition';
    else if (typeof state.chess.in_draw === 'function' && state.chess.in_draw()) status = 'Draw';
    else if (state.chess.in_check()) status = state.chess.turn() === 'w' ? 'White in check!' : 'Black in check!';
    statusEl.textContent = status;

    const roleText = state.gameMode === 'local'
        ? 'Local 2-Player'
        : (state.playerRole === 'w' ? 'White' : state.playerRole === 'b' ? 'Black' : 'Spectator');
    roleEl.textContent = roleText;

    const whiteMetaEl = document.getElementById('whitePlayerMeta');
    const blackMetaEl = document.getElementById('blackPlayerMeta');
    if (whiteMetaEl) whiteMetaEl.textContent = state.playerProfiles.white ? `${state.playerProfiles.white.username} (${state.playerProfiles.white.rating})` : 'Waiting...';
    if (blackMetaEl) blackMetaEl.textContent = state.playerProfiles.black ? `${state.playerProfiles.black.username} (${state.playerProfiles.black.rating})` : 'Waiting...';
}

export function updateMoveHistory(onNavigateMove) {
    const moveListEl = document.getElementById('moveList');
    if (!moveListEl) return;
    const history = state.moveHistorySAN.length ? state.moveHistorySAN : state.chess.history();
    if (history.length === 0) {
        moveListEl.innerHTML = '<span style="color:#6b6966">No moves yet</span>';
        return;
    }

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
    moveListEl.querySelectorAll('.move-white, .move-black').forEach((el) => {
        el.style.cursor = 'pointer';
        el.addEventListener('click', () => {
            const idx = parseInt(el.dataset.moveIdx, 10);
            onNavigateMove(idx);
            moveListEl.querySelectorAll('.move-white.active, .move-black.active').forEach((x) => x.classList.remove('active'));
            el.classList.add('active');
        });
    });
    if (state.viewAtMoveIndex !== null) {
        const activeIdx = state.viewAtMoveIndex - 1;
        const active = moveListEl.querySelector(`[data-move-idx="${activeIdx}"]`);
        if (active) active.classList.add('active');
    }
    moveListEl.scrollTop = moveListEl.scrollHeight;
}
