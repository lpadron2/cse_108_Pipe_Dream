(function () {
    "use strict";

    var COLS = 10;
    var ROWS = 7;
    var TILE_SIZE = 64;
    var BOARD_OFFSET = TILE_SIZE * 0.375;
    var CANVAS_WIDTH = COLS * TILE_SIZE + BOARD_OFFSET * 2;
    var CANVAS_HEIGHT = ROWS * TILE_SIZE + BOARD_OFFSET * 2;
    var QUEUE_SIZE = 5;
    var OUTLET_SIDES = ["top", "right", "bottom", "left"];

    var DIR_N = 0;
    var DIR_E = 1;
    var DIR_S = 2;
    var DIR_W = 3;

    var OPPOSITE = [DIR_S, DIR_W, DIR_N, DIR_E];
    var DR = [-1, 0, 1, 0];
    var DC = [0, 1, 0, -1];

    var PIPE_TYPES = ["H", "V", "X", "NE", "NW", "SE", "SW"];

    var PIPE_PORTS = {
        H: [DIR_W, DIR_E],
        V: [DIR_N, DIR_S],
        NE: [DIR_N, DIR_E],
        NW: [DIR_N, DIR_W],
        SE: [DIR_S, DIR_E],
        SW: [DIR_S, DIR_W]
    };

    var audio = new AudioEngine();
    var settings = BackendAPI.loadSettings();
    var gameMusicActive = false;

    var canvas = document.getElementById("game-canvas");
    var ctx = canvas.getContext("2d");
    var queueCanvases = document.querySelectorAll(".queue-canvas");

    var hudLevel = document.getElementById("hud-level");
    var hudScore = document.getElementById("hud-score");
    var hudRoutePipes = document.getElementById("hud-route-pipes");
    var hudTimer = document.getElementById("hud-timer");

    var btnMute = document.getElementById("btn-mute");
    var btnMusic = document.getElementById("btn-music");
    var btnPause = document.getElementById("btn-pause");
    var btnHelp = document.getElementById("btn-help");
    var btnSettings = document.getElementById("btn-settings");
    var btnRestart = document.getElementById("btn-restart");
    var btnMenu = document.getElementById("btn-menu");
    var btnFastFlow = document.getElementById("btn-fast-flow");

    var boardOverlay = document.getElementById("board-overlay");
    var overlayTitle = document.getElementById("overlay-title");
    var overlayMessage = document.getElementById("overlay-message");
    var btnOverlayPrimary = document.getElementById("btn-overlay-primary");
    var btnOverlaySecondary = document.getElementById("btn-overlay-secondary");

    var modalHelp = document.getElementById("modal-help");
    var modalSettings = document.getElementById("modal-settings");
    var inputPreview = document.getElementById("setting-preview");

    var state = {
        level: 1,
        score: 0,
        filledCount: 0,
        outletSide: "right",
        outletIndex: 0,
        countdown: 30.0,
        lastTickSecond: 30,
        phase: "COUNTDOWN",
        paused: true,
        fastFlow: false,
        baseFlowSpeed: 0.45,
        grid: [],
        queue: [],
        hoverCell: null,
        flowHead: null,
        moveLog: [],
        lastTimestamp: 0
    };

    function setupHighDPICanvas(targetCanvas, logicalWidth, logicalHeight) {
        var dpr = window.devicePixelRatio || 1;
        targetCanvas.width = logicalWidth * dpr;
        targetCanvas.height = logicalHeight * dpr;
        targetCanvas.style.width = logicalWidth + "px";
        targetCanvas.style.height = logicalHeight + "px";
        var targetCtx = targetCanvas.getContext("2d");
        targetCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return targetCtx;
    }

    function createEmptyCell() {
        return {
            type: "EMPTY",
            startDir: -1,
            filled: false,
            progress: 0,
            entryDir: -1,
            exitDir: -1,
            channels: null
        };
    }

    function createPipeCell(pipeType) {
        var cell = createEmptyCell();
        cell.type = pipeType;
        if (pipeType === "X") {
            cell.channels = {
                H: { filled: false, progress: 0, entryDir: -1, exitDir: -1 },
                V: { filled: false, progress: 0, entryDir: -1, exitDir: -1 }
            };
        }
        return cell;
    }

    function randomPipeType() {
        var idx = Math.floor(Math.random() * PIPE_TYPES.length);
        return PIPE_TYPES[idx];
    }

    function hasAnyFluid(cell) {
        if (cell.type === "START") {
            return true;
        }
        if (cell.type === "X") {
            return cell.channels.H.filled || cell.channels.H.progress > 0 ||
                   cell.channels.V.filled || cell.channels.V.progress > 0;
        }
        return cell.filled || cell.progress > 0;
    }

    function returnToMenu() {
        state.paused = true;
        hideOverlay();
        closeAllModals();
        gameMusicActive = false;
        audio.fadeOutBackgroundMusic();
        if (window.AuthUI && typeof window.AuthUI.showLandingPage === "function") {
            window.AuthUI.showLandingPage();
        }
    }

    function initLevel(levelNum, resetScore) {
        if (resetScore) {
            state.score = 0;
        }

        state.level = levelNum;
        state.filledCount = 0;
        state.outletSide = OUTLET_SIDES[Math.floor(Math.random() * OUTLET_SIDES.length)];
        state.outletIndex = Math.floor(Math.random() *
            (state.outletSide === "top" || state.outletSide === "bottom" ? COLS : ROWS));
        state.countdown = Math.max(8.0, 30.0 - (levelNum - 1) * 1.0);
        state.lastTickSecond = Math.ceil(state.countdown);
        state.phase = "COUNTDOWN";
        state.paused = false;
        state.fastFlow = false;
        state.baseFlowSpeed = Math.min(1.15, 0.42 + (levelNum - 1) * 0.08);
        state.moveLog = [];

        btnFastFlow.classList.remove("active");
        btnPause.textContent = "Pause";
        hideOverlay();

        state.grid = [];
        for (var r = 0; r < ROWS; r++) {
            var row = [];
            for (var c = 0; c < COLS; c++) {
                row.push(createEmptyCell());
            }
            state.grid.push(row);
        }

        var startR = 1 + Math.floor(Math.random() * (ROWS - 2));
        var startC = 1 + Math.floor(Math.random() * (COLS - 2));
        var startDir = Math.floor(Math.random() * 4);

        var startCell = createEmptyCell();
        startCell.type = "START";
        startCell.startDir = startDir;
        startCell.exitDir = startDir;
        startCell.filled = false;
        startCell.progress = 0;
        state.grid[startR][startC] = startCell;

        state.flowHead = {
            r: startR,
            c: startC,
            entryDir: -1,
            exitDir: startDir,
            channel: null,
            progress: 0
        };

        var blockerCount = Math.min(8, Math.max(0, (levelNum - 1) * 2));
        var placedBlockers = 0;
        var guard = 0;
        var immediateR = startR + DR[startDir];
        var immediateC = startC + DC[startDir];

        while (placedBlockers < blockerCount && guard < 100) {
            guard++;
            var br = Math.floor(Math.random() * ROWS);
            var bc = Math.floor(Math.random() * COLS);
            if (state.grid[br][bc].type !== "EMPTY") {
                continue;
            }
            if (br === immediateR && bc === immediateC) {
                continue;
            }
            var blockCell = createEmptyCell();
            blockCell.type = "BLOCK";
            state.grid[br][bc] = blockCell;
            placedBlockers++;
        }

        state.queue = [];
        for (var i = 0; i < QUEUE_SIZE; i++) {
            state.queue.push(randomPipeType());
        }

        updateHUD();
        renderQueue();
    }

    function placePipeAt(r, c) {
        if (state.paused || state.phase === "WON" || state.phase === "LOST") {
            return;
        }

        var cell = state.grid[r][c];
        if (cell.type === "START" || cell.type === "BLOCK") {
            return;
        }
        if (hasAnyFluid(cell)) {
            return;
        }

        var nextPiece = state.queue.shift();
        state.queue.push(randomPipeType());

        var isReplacement = cell.type !== "EMPTY";
        if (isReplacement) {
            state.score = Math.max(0, state.score - 50);
            audio.playReplace();
        } else {
            audio.playPlace();
        }

        state.grid[r][c] = createPipeCell(nextPiece);
        state.moveLog.push({
            r: r,
            c: c,
            piece: nextPiece,
            replaced: isReplacement,
            timestamp: Date.now()
        });

        updateHUD();
        renderQueue();
    }

    function getExitDirection(cell, entryDir) {
        if (cell.type === "X") {
            if (entryDir === DIR_N || entryDir === DIR_S) {
                if (cell.channels.V.filled || cell.channels.V.progress > 0) {
                    return null;
                }
                return { exitDir: OPPOSITE[entryDir], channel: "V" };
            }
            if (entryDir === DIR_E || entryDir === DIR_W) {
                if (cell.channels.H.filled || cell.channels.H.progress > 0) {
                    return null;
                }
                return { exitDir: OPPOSITE[entryDir], channel: "H" };
            }
            return null;
        }

        var ports = PIPE_PORTS[cell.type];
        if (!ports) {
            return null;
        }
        if (cell.filled || cell.progress > 0) {
            return null;
        }
        if (ports[0] === entryDir) {
            return { exitDir: ports[1], channel: null };
        }
        if (ports[1] === entryDir) {
            return { exitDir: ports[0], channel: null };
        }
        return null;
    }

    function reachesOutlet(r, c) {
        if (state.outletSide === "top") {
            return r === -1 && c === state.outletIndex;
        }
        if (state.outletSide === "right") {
            return c === COLS && r === state.outletIndex;
        }
        if (state.outletSide === "bottom") {
            return r === ROWS && c === state.outletIndex;
        }
        return c === -1 && r === state.outletIndex;
    }

    function finishLevel(won) {
        state.phase = won ? "WON" : "LOST";
        state.fastFlow = false;
        btnFastFlow.classList.remove("active");

        if (won) {
            var routeBonus = state.filledCount * 100;
            var levelBonus = 500 + routeBonus;
            state.score += levelBonus;
            audio.playWin();
            showOverlay(
                "LEVEL " + state.level + " COMPLETE!",
                "Outlet reached after " + state.filledCount + " pipes. Route bonus: +" + routeBonus + " pts.",
                "Next Level",
                function () {
                    initLevel(state.level + 1, false);
                },
                "Main Menu",
                returnToMenu
            );
        } else {
            audio.playLose();
            showOverlay(
                "PIPELINE LEAK!",
                "Fluid stopped after " + state.filledCount + " pipes. Final Score: " + state.score + ".",
                "Play Again",
                function () {
                    initLevel(1, true);
                },
                "Main Menu",
                returnToMenu
            );
        }

        updateHUD();

        BackendAPI.logLevelResult({
            level: state.level,
            won: won,
            score: state.score,
            filledCount: state.filledCount
        }, function (data) {
            if (data && data.user && window.AuthUI && typeof window.AuthUI.updateStats === "function") {
                window.AuthUI.updateStats(data.user);
            }
        });
    }

    function advanceFluidHead() {
        var head = state.flowHead;
        var currentCell = state.grid[head.r][head.c];

        if (currentCell.type === "START") {
            currentCell.filled = true;
            currentCell.progress = 1;
        } else if (currentCell.type === "X") {
            var ch = currentCell.channels[head.channel];
            ch.filled = true;
            ch.progress = 1;
            state.filledCount++;

            var basePts = state.fastFlow ? 200 : 100;
            state.score += basePts;

            if (currentCell.channels.H.filled && currentCell.channels.V.filled) {
                state.score += 250;
                audio.playCrossBonus();
            } else {
                audio.playFlowStep();
            }
        } else {
            currentCell.filled = true;
            currentCell.progress = 1;
            state.filledCount++;
            state.score += state.fastFlow ? 200 : 100;
            audio.playFlowStep();
        }

        var nr = head.r + DR[head.exitDir];
        var nc = head.c + DC[head.exitDir];

        if (nr < 0 || nr >= ROWS || nc < 0 || nc >= COLS) {
            finishLevel(reachesOutlet(nr, nc));
            return;
        }

        var nextCell = state.grid[nr][nc];
        var entryDir = OPPOSITE[head.exitDir];
        var nextRoute = getExitDirection(nextCell, entryDir);

        if (!nextRoute) {
            finishLevel(false);
            return;
        }

        if (nextCell.type === "X") {
            var nextCh = nextCell.channels[nextRoute.channel];
            nextCh.entryDir = entryDir;
            nextCh.exitDir = nextRoute.exitDir;
            nextCh.progress = 0;
        } else {
            nextCell.entryDir = entryDir;
            nextCell.exitDir = nextRoute.exitDir;
            nextCell.progress = 0;
        }

        state.flowHead = {
            r: nr,
            c: nc,
            entryDir: entryDir,
            exitDir: nextRoute.exitDir,
            channel: nextRoute.channel,
            progress: 0
        };

        updateHUD();
    }

    function updateSimulation(dt) {
        if (state.paused) {
            return;
        }

        if (state.phase === "COUNTDOWN") {
            var drainRate = state.fastFlow ? 5.0 : 1.0;
            state.countdown -= dt * drainRate;

            var wholeSec = Math.ceil(state.countdown);
            if (wholeSec < state.lastTickSecond && wholeSec > 0 && wholeSec <= 5) {
                audio.playTick();
            }
            state.lastTickSecond = wholeSec;

            if (state.countdown <= 0) {
                state.countdown = 0;
                state.phase = "FLOWING";
            }
            updateHUD();
            return;
        }

        if (state.phase === "FLOWING" && state.flowHead) {
            var speed = state.baseFlowSpeed * (state.fastFlow ? 4.0 : 1.0);
            state.flowHead.progress += speed * dt;

            var activeCell = state.grid[state.flowHead.r][state.flowHead.c];
            if (activeCell.type === "X") {
                activeCell.channels[state.flowHead.channel].progress = Math.min(1, state.flowHead.progress);
            } else {
                activeCell.progress = Math.min(1, state.flowHead.progress);
            }

            if (state.flowHead.progress >= 1.0) {
                advanceFluidHead();
            }
        }
    }

    function drawPipeShape(targetCtx, type, x, y, s, color, lineWidth) {
        var h = s / 2;
        targetCtx.strokeStyle = color;
        targetCtx.lineWidth = lineWidth;
        targetCtx.lineCap = "butt";

        if (type === "H" || type === "X") {
            targetCtx.beginPath();
            targetCtx.moveTo(x, y + h);
            targetCtx.lineTo(x + s, y + h);
            targetCtx.stroke();
        }
        if (type === "V" || type === "X") {
            targetCtx.beginPath();
            targetCtx.moveTo(x + h, y);
            targetCtx.lineTo(x + h, y + s);
            targetCtx.stroke();
        }
        if (type === "NE") {
            targetCtx.beginPath();
            targetCtx.arc(x + s, y, h, Math.PI / 2, Math.PI, false);
            targetCtx.stroke();
        }
        if (type === "NW") {
            targetCtx.beginPath();
            targetCtx.arc(x, y, h, 0, Math.PI / 2, false);
            targetCtx.stroke();
        }
        if (type === "SE") {
            targetCtx.beginPath();
            targetCtx.arc(x + s, y + s, h, Math.PI, 1.5 * Math.PI, false);
            targetCtx.stroke();
        }
        if (type === "SW") {
            targetCtx.beginPath();
            targetCtx.arc(x, y + s, h, -Math.PI / 2, 0, false);
            targetCtx.stroke();
        }
    }

    function drawFlanges(targetCtx, type, x, y, s) {
        var h = s / 2;
        var flangeLen = 28;
        var flangeThick = 5;
        targetCtx.fillStyle = "#64748b";

        var dirs = [];
        if (type === "X") {
            dirs = [DIR_N, DIR_E, DIR_S, DIR_W];
        } else if (PIPE_PORTS[type]) {
            dirs = PIPE_PORTS[type];
        }

        for (var i = 0; i < dirs.length; i++) {
            var d = dirs[i];
            if (d === DIR_N) {
                targetCtx.fillRect(x + h - flangeLen / 2, y, flangeLen, flangeThick);
            } else if (d === DIR_S) {
                targetCtx.fillRect(x + h - flangeLen / 2, y + s - flangeThick, flangeLen, flangeThick);
            } else if (d === DIR_W) {
                targetCtx.fillRect(x, y + h - flangeLen / 2, flangeThick, flangeLen);
            } else if (d === DIR_E) {
                targetCtx.fillRect(x + s - flangeThick, y + h - flangeLen / 2, flangeThick, flangeLen);
            }
        }
    }

    function drawPipeBase(targetCtx, type, x, y, s, alpha) {
        targetCtx.save();
        targetCtx.globalAlpha = alpha !== undefined ? alpha : 1.0;

        drawPipeShape(targetCtx, type, x, y, s, "#475569", 24);
        drawPipeShape(targetCtx, type, x, y, s, "#0f172a", 14);
        drawFlanges(targetCtx, type, x, y, s);

        targetCtx.restore();
    }

    function drawStraightFluid(targetCtx, entryDir, progress, x, y, s) {
        var h = s / 2;
        targetCtx.strokeStyle = "#10b981";
        targetCtx.lineWidth = 12;
        targetCtx.lineCap = "butt";
        targetCtx.beginPath();

        if (entryDir === DIR_W) {
            targetCtx.moveTo(x, y + h);
            targetCtx.lineTo(x + s * progress, y + h);
        } else if (entryDir === DIR_E) {
            targetCtx.moveTo(x + s, y + h);
            targetCtx.lineTo(x + s - s * progress, y + h);
        } else if (entryDir === DIR_N) {
            targetCtx.moveTo(x + h, y);
            targetCtx.lineTo(x + h, y + s * progress);
        } else if (entryDir === DIR_S) {
            targetCtx.moveTo(x + h, y + s);
            targetCtx.lineTo(x + h, y + s - s * progress);
        }
        targetCtx.stroke();
    }

    function drawCornerFluid(targetCtx, type, entryDir, progress, x, y, s) {
        var h = s / 2;
        var halfPi = Math.PI / 2;
        var cx = x;
        var cy = y;
        var startA = 0;
        var endA = 0;
        var ccw = false;

        if (type === "NE") {
            cx = x + s;
            cy = y;
            if (entryDir === DIR_N) {
                startA = Math.PI;
                endA = Math.PI - halfPi * progress;
                ccw = true;
            } else {
                startA = halfPi;
                endA = halfPi + halfPi * progress;
                ccw = false;
            }
        } else if (type === "NW") {
            cx = x;
            cy = y;
            if (entryDir === DIR_N) {
                startA = 0;
                endA = halfPi * progress;
                ccw = false;
            } else {
                startA = halfPi;
                endA = halfPi - halfPi * progress;
                ccw = true;
            }
        } else if (type === "SE") {
            cx = x + s;
            cy = y + s;
            if (entryDir === DIR_S) {
                startA = Math.PI;
                endA = Math.PI + halfPi * progress;
                ccw = false;
            } else {
                startA = 1.5 * Math.PI;
                endA = 1.5 * Math.PI - halfPi * progress;
                ccw = true;
            }
        } else if (type === "SW") {
            cx = x;
            cy = y + s;
            if (entryDir === DIR_S) {
                startA = 0;
                endA = -halfPi * progress;
                ccw = true;
            } else {
                startA = -halfPi;
                endA = -halfPi + halfPi * progress;
                ccw = false;
            }
        }

        targetCtx.strokeStyle = "#10b981";
        targetCtx.lineWidth = 12;
        targetCtx.lineCap = "butt";
        targetCtx.beginPath();
        targetCtx.arc(cx, cy, h, startA, endA, ccw);
        targetCtx.stroke();
    }

    function drawStartValve(targetCtx, cell, x, y, s) {
        var h = s / 2;
        var d = cell.startDir;

        targetCtx.strokeStyle = "#475569";
        targetCtx.lineWidth = 24;
        targetCtx.beginPath();
        targetCtx.moveTo(x + h, y + h);
        targetCtx.lineTo(x + h + DC[d] * h, y + h + DR[d] * h);
        targetCtx.stroke();

        targetCtx.strokeStyle = "#0f172a";
        targetCtx.lineWidth = 14;
        targetCtx.beginPath();
        targetCtx.moveTo(x + h, y + h);
        targetCtx.lineTo(x + h + DC[d] * h, y + h + DR[d] * h);
        targetCtx.stroke();

        if (cell.progress > 0) {
            targetCtx.strokeStyle = "#10b981";
            targetCtx.lineWidth = 12;
            targetCtx.beginPath();
            targetCtx.moveTo(x + h, y + h);
            targetCtx.lineTo(
                x + h + DC[d] * h * cell.progress,
                y + h + DR[d] * h * cell.progress
            );
            targetCtx.stroke();
        }

        targetCtx.fillStyle = "#1e293b";
        targetCtx.strokeStyle = "#38bdf8";
        targetCtx.lineWidth = 3;
        targetCtx.beginPath();
        targetCtx.arc(x + h, y + h, 18, 0, Math.PI * 2);
        targetCtx.fill();
        targetCtx.stroke();

        targetCtx.fillStyle = "#38bdf8";
        targetCtx.beginPath();
        targetCtx.arc(x + h + DC[d] * 8, y + h + DR[d] * 8, 4, 0, Math.PI * 2);
        targetCtx.fill();
    }

    function drawBlocker(targetCtx, x, y, s) {
        targetCtx.fillStyle = "#334155";
        targetCtx.fillRect(x + 4, y + 4, s - 8, s - 8);
        targetCtx.strokeStyle = "#475569";
        targetCtx.lineWidth = 2;
        targetCtx.strokeRect(x + 4, y + 4, s - 8, s - 8);

        targetCtx.strokeStyle = "#1e293b";
        targetCtx.beginPath();
        targetCtx.moveTo(x + 10, y + 10);
        targetCtx.lineTo(x + s - 10, y + s - 10);
        targetCtx.moveTo(x + s - 10, y + 10);
        targetCtx.lineTo(x + 10, y + s - 10);
        targetCtx.stroke();
    }

    function drawOutlet(targetCtx) {
        var x;
        var y;
        var endX;
        var endY;

        if (state.outletSide === "top") {
            x = (state.outletIndex + 0.5) * TILE_SIZE;
            y = 0;
            endX = x;
            endY = -14;
        } else if (state.outletSide === "right") {
            x = COLS * TILE_SIZE;
            y = (state.outletIndex + 0.5) * TILE_SIZE;
            endX = x + 14;
            endY = y;
        } else if (state.outletSide === "bottom") {
            x = (state.outletIndex + 0.5) * TILE_SIZE;
            y = ROWS * TILE_SIZE;
            endX = x;
            endY = y + 14;
        } else {
            x = 0;
            y = (state.outletIndex + 0.5) * TILE_SIZE;
            endX = x - 14;
            endY = y;
        }

        targetCtx.lineCap = "butt";
        targetCtx.strokeStyle = "#64748b";
        targetCtx.lineWidth = 14;
        targetCtx.beginPath();
        targetCtx.moveTo(x, y);
        targetCtx.lineTo(endX, endY);
        targetCtx.stroke();

        targetCtx.strokeStyle = "#10b981";
        targetCtx.lineWidth = 6;
        targetCtx.beginPath();
        targetCtx.moveTo(x, y);
        targetCtx.lineTo(endX, endY);
        targetCtx.stroke();

        targetCtx.fillStyle = "#0f172a";
        targetCtx.strokeStyle = "#34d399";
        targetCtx.lineWidth = 3;
        targetCtx.beginPath();
        targetCtx.arc(endX, endY, 8, 0, Math.PI * 2);
        targetCtx.fill();
        targetCtx.stroke();
    }

    function renderBoard() {
        ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
        ctx.save();
        ctx.translate(BOARD_OFFSET, BOARD_OFFSET);

        for (var r = 0; r < ROWS; r++) {
            for (var c = 0; c < COLS; c++) {
                var x = c * TILE_SIZE;
                var y = r * TILE_SIZE;

                ctx.fillStyle = (r + c) % 2 === 0 ? "#0d1627" : "#111c30";
                ctx.fillRect(x, y, TILE_SIZE, TILE_SIZE);

                ctx.strokeStyle = "#1e293b";
                ctx.lineWidth = 1;
                ctx.strokeRect(x + 0.5, y + 0.5, TILE_SIZE - 1, TILE_SIZE - 1);

                var cell = state.grid[r][c];
                if (cell.type === "START") {
                    drawStartValve(ctx, cell, x, y, TILE_SIZE);
                } else if (cell.type === "BLOCK") {
                    drawBlocker(ctx, x, y, TILE_SIZE);
                } else if (cell.type !== "EMPTY") {
                    drawPipeBase(ctx, cell.type, x, y, TILE_SIZE, 1.0);

                    if (cell.type === "X") {
                        if (cell.channels.H.progress > 0) {
                            drawStraightFluid(ctx, cell.channels.H.entryDir, cell.channels.H.progress, x, y, TILE_SIZE);
                        }
                        if (cell.channels.V.progress > 0) {
                            drawStraightFluid(ctx, cell.channels.V.entryDir, cell.channels.V.progress, x, y, TILE_SIZE);
                        }
                    } else if (cell.progress > 0) {
                        if (cell.type === "H" || cell.type === "V") {
                            drawStraightFluid(ctx, cell.entryDir, cell.progress, x, y, TILE_SIZE);
                        } else {
                            drawCornerFluid(ctx, cell.type, cell.entryDir, cell.progress, x, y, TILE_SIZE);
                        }
                    }
                }
            }
        }

        drawOutlet(ctx);

        if (settings.showPreview && state.hoverCell && !state.paused &&
            (state.phase === "COUNTDOWN" || state.phase === "FLOWING")) {
            var hr = state.hoverCell.r;
            var hc = state.hoverCell.c;
            var hx = hc * TILE_SIZE;
            var hy = hr * TILE_SIZE;
            var hCell = state.grid[hr][hc];

            if (hCell.type === "START" || hCell.type === "BLOCK" || hasAnyFluid(hCell)) {
                ctx.fillStyle = "rgba(239, 68, 68, 0.2)";
                ctx.fillRect(hx, hy, TILE_SIZE, TILE_SIZE);
            } else {
                drawPipeBase(ctx, state.queue[0], hx, hy, TILE_SIZE, 0.4);
                ctx.strokeStyle = "#38bdf8";
                ctx.lineWidth = 2;
                ctx.strokeRect(hx + 1, hy + 1, TILE_SIZE - 2, TILE_SIZE - 2);
            }
        }
        ctx.restore();
    }

    function renderQueue() {
        for (var i = 0; i < queueCanvases.length; i++) {
            var qCanvas = queueCanvases[i];
            var qCtx = qCanvas.getContext("2d");
            qCtx.clearRect(0, 0, TILE_SIZE, TILE_SIZE);
            if (state.queue[i]) {
                drawPipeBase(qCtx, state.queue[i], 0, 0, TILE_SIZE, 1.0);
            }
        }
    }

    function updateHUD() {
        hudLevel.textContent = String(state.level);
        hudScore.textContent = String(state.score);
        hudRoutePipes.textContent = String(state.filledCount);

        if (state.phase === "COUNTDOWN") {
            hudTimer.textContent = state.countdown.toFixed(1) + "s";
            hudTimer.classList.add("accent-warn");
            hudTimer.classList.remove("accent-green");
        } else if (state.phase === "FLOWING") {
            hudTimer.textContent = "FLOWING";
            hudTimer.classList.remove("accent-warn");
            hudTimer.classList.add("accent-green");
        } else if (state.phase === "WON") {
            hudTimer.textContent = "CLEARED";
            hudTimer.classList.remove("accent-warn");
            hudTimer.classList.add("accent-green");
        } else {
            hudTimer.textContent = "LEAKED";
            hudTimer.classList.add("accent-warn");
            hudTimer.classList.remove("accent-green");
        }
    }

    function showOverlay(title, msg, primaryText, primaryFn, secondaryText, secondaryFn) {
        overlayTitle.textContent = title;
        overlayMessage.textContent = msg;
        btnOverlayPrimary.textContent = primaryText;
        btnOverlayPrimary.onclick = primaryFn;

        if (secondaryText && typeof secondaryFn === "function") {
            btnOverlaySecondary.textContent = secondaryText;
            btnOverlaySecondary.onclick = secondaryFn;
            btnOverlaySecondary.classList.remove("hidden");
        } else {
            btnOverlaySecondary.classList.add("hidden");
        }
        boardOverlay.classList.remove("hidden");
    }

    function hideOverlay() {
        boardOverlay.classList.add("hidden");
    }

    function togglePause() {
        if (state.phase === "WON" || state.phase === "LOST") {
            return;
        }
        state.paused = !state.paused;
        if (state.paused) {
            btnPause.textContent = "Resume";
            showOverlay(
                "PAUSED",
                "Press P or click Resume to continue.",
                "Resume",
                togglePause,
                "Main Menu",
                returnToMenu
            );
        } else {
            btnPause.textContent = "Pause";
            hideOverlay();
        }
    }

    function toggleFastFlow() {
        if (state.paused || state.phase === "WON" || state.phase === "LOST") {
            return;
        }
        state.fastFlow = !state.fastFlow;
        if (state.fastFlow) {
            btnFastFlow.classList.add("active");
        } else {
            btnFastFlow.classList.remove("active");
        }
    }

    function applySettingsToUI() {
        audio.setMuted(settings.muted);
        btnMute.textContent = settings.muted ? "Sound: OFF" : "Sound: ON";
        btnMusic.textContent = settings.musicEnabled ? "Music: ON" : "Music: OFF";
        btnMusic.setAttribute("aria-pressed", String(settings.musicEnabled));
        inputPreview.checked = settings.showPreview;
    }

    function openModal(modalEl) {
        if (!state.paused && (state.phase === "COUNTDOWN" || state.phase === "FLOWING")) {
            state.paused = true;
            btnPause.textContent = "Resume";
        }
        modalEl.classList.remove("hidden");
    }

    function closeAllModals() {
        modalHelp.classList.add("hidden");
        modalSettings.classList.add("hidden");
    }

    canvas.addEventListener("mousemove", function (e) {
        var rect = canvas.getBoundingClientRect();
        var mx = e.clientX - rect.left - BOARD_OFFSET;
        var my = e.clientY - rect.top - BOARD_OFFSET;
        var c = Math.floor(mx / TILE_SIZE);
        var r = Math.floor(my / TILE_SIZE);

        if (r >= 0 && r < ROWS && c >= 0 && c < COLS) {
            state.hoverCell = { r: r, c: c };
        } else {
            state.hoverCell = null;
        }
    });

    canvas.addEventListener("mouseleave", function () {
        state.hoverCell = null;
    });

    canvas.addEventListener("click", function (e) {
        audio.init();
        var rect = canvas.getBoundingClientRect();
        var mx = e.clientX - rect.left - BOARD_OFFSET;
        var my = e.clientY - rect.top - BOARD_OFFSET;
        var c = Math.floor(mx / TILE_SIZE);
        var r = Math.floor(my / TILE_SIZE);

        if (r >= 0 && r < ROWS && c >= 0 && c < COLS) {
            placePipeAt(r, c);
        }
    });

    btnMute.addEventListener("click", function () {
        settings.muted = !settings.muted;
        BackendAPI.saveSettings(settings);
        applySettingsToUI();
    });

    btnMusic.addEventListener("click", function () {
        settings.musicEnabled = !settings.musicEnabled;
        BackendAPI.saveSettings(settings);
        applySettingsToUI();

        if (gameMusicActive) {
            if (settings.musicEnabled) {
                audio.playBackgroundMusic();
            } else {
                audio.fadeOutBackgroundMusic();
            }
        }
    });

    btnPause.addEventListener("click", togglePause);

    btnHelp.addEventListener("click", function () {
        openModal(modalHelp);
    });

    btnSettings.addEventListener("click", function () {
        openModal(modalSettings);
    });

    btnRestart.addEventListener("click", function () {
        initLevel(1, true);
    });

    btnMenu.addEventListener("click", returnToMenu);

    btnFastFlow.addEventListener("click", toggleFastFlow);

    inputPreview.addEventListener("change", function () {
        settings.showPreview = inputPreview.checked;
        BackendAPI.saveSettings(settings);
    });

    var closeButtons = document.querySelectorAll("[data-close]");
    for (var i = 0; i < closeButtons.length; i++) {
        closeButtons[i].addEventListener("click", function () {
            closeAllModals();
        });
    }

    window.addEventListener("keydown", function (e) {
        if (document.getElementById("game-shell").classList.contains("hidden")) {
            return;
        }
        if (e.code === "Space") {
            e.preventDefault();
            toggleFastFlow();
        } else if (e.key === "p" || e.key === "P") {
            togglePause();
        } else if (e.key === "m" || e.key === "M") {
            settings.muted = !settings.muted;
            BackendAPI.saveSettings(settings);
            applySettingsToUI();
        } else if (e.key === "Escape") {
            closeAllModals();
        }
    });

    function gameLoop(timestamp) {
        if (!state.lastTimestamp) {
            state.lastTimestamp = timestamp;
        }
        var dt = (timestamp - state.lastTimestamp) / 1000;
        state.lastTimestamp = timestamp;

        if (dt > 0.1) {
            dt = 0.1;
        }

        updateSimulation(dt);
        renderBoard();
        window.requestAnimationFrame(gameLoop);
    }

    window.PipeGame = {
        lockForAuth: function () {
            state.paused = true;
        },
        unlockAndStart: function (user) {
            gameMusicActive = true;
            if (settings.musicEnabled) {
                audio.playBackgroundMusic();
            }
            state.score = user.current_score;
            initLevel(user.current_level, false);
        }
    };

    ctx = setupHighDPICanvas(canvas, CANVAS_WIDTH, CANVAS_HEIGHT);
    for (var q = 0; q < queueCanvases.length; q++) {
        setupHighDPICanvas(queueCanvases[q], TILE_SIZE, TILE_SIZE);
    }
    applySettingsToUI();
    initLevel(1, true);
    state.paused = true; // we keep it paused until state is logged in
    window.requestAnimationFrame(gameLoop);
})();