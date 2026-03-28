(function () {
  "use strict";

  const TILE = 32;

  const DIR = { UP: 0, RIGHT: 1, DOWN: 2, LEFT: 3 };
  const DIR_VEC = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];

  /** @type {HTMLCanvasElement} */
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const elScore = document.getElementById("score");
  const elLives = document.getElementById("lives");
  const elLevel = document.getElementById("level");
  const overlay = document.getElementById("overlay");
  const overlayTitle = document.getElementById("overlay-title");
  const overlayMsg = document.getElementById("overlay-msg");
  const btnRestart = document.getElementById("btn-restart");

  const CELL = {
    EMPTY: 0,
    BRICK: 1,
    STEEL: 2,
  };

  /** @returns {number[][]} */
  function parseMap(lines) {
    const map = [];
    for (let r = 0; r < lines.length; r++) {
      const row = [];
      for (let c = 0; c < lines[r].length; c++) {
        const ch = lines[r][c];
        if (ch === "#") row.push(CELL.BRICK);
        else if (ch === "@") row.push(CELL.STEEL);
        else row.push(CELL.EMPTY);
      }
      map.push(row);
    }
    return map;
  }

  const MAP_LINES = [
    "##########################",
    "#........................#",
    "#..##..##......##..##....#",
    "#..##..##......##..##....#",
    "#........................#",
    "#....##....##....##......#",
    "#....##....##....##......#",
    "#........................#",
    "#..##......##......##....#",
    "#..##......##......##....#",
    "#........................#",
    "#......@@@@@@@@..........#",
    "#......@@@@@@@@..........#",
    "#........................#",
    "#..##..##......##..##....#",
    "#..##..##......##..##....#",
    "#........................#",
    "#....##....@@....##......#",
    "#....##....@@....##......#",
    "#........................#",
    "#..##......##......##....#",
    "#..##......##......##....#",
    "#........................#",
    "#......@@@@@@@@..........#",
    "#......@@@@@@@@..........#",
    "#........................#",
    "##########################",
  ];

  const ROWS = MAP_LINES.length;
  const COLS = MAP_LINES[0].length;
  const W = COLS * TILE;
  const H = ROWS * TILE;

  let grid = parseMap(MAP_LINES);
  let score = 0;
  let lives = 3;
  let level = 1;
  let gameOver = false;
  let pausedOverlay = false;

  const TANK_SIZE = 28;
  const BULLET_R = 4;
  const BULLET_SPEED = 340;
  const PLAYER_SPEED = 140;
  const ENEMY_BASE_SPEED = 95;
  const FIRE_COOLDOWN_MS = 450;
  const ENEMY_FIRE_MIN = 800;
  const ENEMY_FIRE_JITTER = 1200;

  /** Uses e.code so movement works with Caps Lock / different e.key behavior. */
  const input = { up: false, down: false, left: false, right: false, fire: false };

  function applyKeyCode(code, down) {
    switch (code) {
      case "KeyW":
      case "ArrowUp":
        input.up = down;
        break;
      case "KeyS":
      case "ArrowDown":
        input.down = down;
        break;
      case "KeyA":
      case "ArrowLeft":
        input.left = down;
        break;
      case "KeyD":
      case "ArrowRight":
        input.right = down;
        break;
      case "Space":
      case "KeyJ":
        input.fire = down;
        break;
      default:
        break;
    }
  }

  function clearInput() {
    input.up = input.down = input.left = input.right = input.fire = false;
  }

  function tankHitbox(x, y) {
    const o = (TILE - TANK_SIZE) / 2;
    return { x: x + o, y: y + o, w: TANK_SIZE, h: TANK_SIZE };
  }

  function rectsOverlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function cellSolid(c, r) {
    if (c < 0 || r < 0 || c >= COLS || r >= ROWS) return true;
    const v = grid[r][c];
    return v === CELL.BRICK || v === CELL.STEEL;
  }

  function cellBlockedRect(rect) {
    const c0 = Math.floor(rect.x / TILE);
    const r0 = Math.floor(rect.y / TILE);
    const c1 = Math.floor((rect.x + rect.w - 1) / TILE);
    const r1 = Math.floor((rect.y + rect.h - 1) / TILE);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        if (cellSolid(c, r)) return true;
      }
    }
    return false;
  }

  function canTankMoveAt(px, py) {
    const hb = tankHitbox(px, py);
    return !cellBlockedRect(hb);
  }

  /** Prefer map center; avoid spawning in steel like "@@@@@@@@" under column COLS/2. */
  function findOpenSpawnInRow(row) {
    const prefer = Math.floor(COLS / 2);
    const order = [prefer];
    for (let k = 1; k < COLS - 2; k++) {
      if (prefer + k < COLS - 1) order.push(prefer + k);
      if (prefer - k > 0) order.push(prefer - k);
    }
    for (const c of order) {
      const px = c * TILE;
      const py = row * TILE;
      if (canTankMoveAt(px, py)) return { x: px, y: py };
    }
    return null;
  }

  function clampTankToGrid(px, py) {
    const maxX = W - TILE;
    const maxY = H - TILE;
    return {
      x: Math.max(0, Math.min(maxX, px)),
      y: Math.max(0, Math.min(maxY, py)),
    };
  }

  function destroyBrickAtPixel(px, py) {
    const c = Math.floor(px / TILE);
    const r = Math.floor(py / TILE);
    if (c >= 0 && r >= 0 && c < COLS && r < ROWS && grid[r][c] === CELL.BRICK) {
      grid[r][c] = CELL.EMPTY;
      return true;
    }
    return false;
  }

  /** @param {{ x:number, y:number, dir:number, speed:number, nextFire:number, aiTick:number, alive:boolean }} t */
  function moveTank(t, dt) {
    if (!t.alive) return;
    const [dx, dy] = DIR_VEC[t.dir];
    const step = t.speed * (dt / 1000);
    let nx = t.x + dx * step;
    let ny = t.y + dy * step;
    const cl = clampTankToGrid(nx, ny);
    nx = cl.x;
    ny = cl.y;
    if (canTankMoveAt(nx, ny)) {
      t.x = nx;
      t.y = ny;
    } else {
      const tryX = canTankMoveAt(nx, t.y);
      const tryY = canTankMoveAt(t.x, ny);
      if (tryX) t.x = nx;
      else if (tryY) t.y = ny;
    }
  }

  function createPlayer() {
    let x = Math.floor(COLS / 2) * TILE;
    let y = (ROWS - 2) * TILE;
    for (let row = ROWS - 2; row >= 2; row--) {
      const spot = findOpenSpawnInRow(row);
      if (spot) {
        x = spot.x;
        y = spot.y;
        break;
      }
    }
    return {
      x,
      y,
      dir: DIR.UP,
      speed: PLAYER_SPEED,
      nextFire: 0,
      alive: true,
      spawnSafeUntil: performance.now() + 2500,
    };
  }

  /** @type {ReturnType<typeof createPlayer>} */
  let player = createPlayer();

  /** @type {{ x:number, y:number, vx:number, vy:number, from:'p'|'e', id?:number }[]} */
  let bullets = [];

  let enemySpawnQueue = 6;
  const MAX_ENEMIES_ON_FIELD = 3;
  /** @type {ReturnType<typeof createEnemy>[]} */
  let enemies = [];
  let nextEnemySpawn = 0;

  function enemySpeed() {
    return ENEMY_BASE_SPEED + (level - 1) * 18;
  }

  function createEnemy(spawnIndex) {
    const slots = [1, 5, 9, 13, 17, 21, 23];
    const c = slots[spawnIndex % slots.length];
    return {
      x: c * TILE,
      y: TILE * 1,
      dir: DIR.DOWN,
      speed: enemySpeed(),
      nextFire: performance.now() + ENEMY_FIRE_MIN + Math.random() * ENEMY_FIRE_JITTER,
      aiTick: 0,
      alive: true,
      id: Math.random(),
    };
  }

  function trySpawnEnemy(now) {
    if (enemySpawnQueue <= 0) return;
    if (enemies.filter((e) => e.alive).length >= MAX_ENEMIES_ON_FIELD) return;
    if (now < nextEnemySpawn) return;
    const spawnIdx = enemies.length;
    const e = createEnemy(spawnIdx);
    const hb = tankHitbox(e.x, e.y);
    if (!cellBlockedRect(hb)) {
      let blockedByTank = false;
      if (player.alive && rectsOverlap(hb, tankHitbox(player.x, player.y))) blockedByTank = true;
      for (const ot of enemies) {
        if (ot.alive && rectsOverlap(hb, tankHitbox(ot.x, ot.y))) blockedByTank = true;
      }
      if (!blockedByTank) {
        enemies.push(e);
        enemySpawnQueue--;
        nextEnemySpawn = now + 1200;
      }
    }
  }

  function resetLevel() {
    grid = parseMap(MAP_LINES);
    bullets = [];
    enemies = [];
    enemySpawnQueue = 5 + level * 2;
    nextEnemySpawn = performance.now() + 500;
    player = createPlayer();
    gameOver = false;
    pausedOverlay = false;
    overlay.classList.add("hidden");
  }

  function fullRestart() {
    score = 0;
    lives = 3;
    level = 1;
    resetLevel();
  }

  function fireBullet(fromTank, fromPlayer) {
    const now = performance.now();
    if (fromPlayer) {
      if (now < player.nextFire || !player.alive) return;
      player.nextFire = now + FIRE_COOLDOWN_MS;
    } else {
      if (now < fromTank.nextFire || !fromTank.alive) return;
      fromTank.nextFire = now + ENEMY_FIRE_MIN + Math.random() * ENEMY_FIRE_JITTER;
    }
    const hb = tankHitbox(fromTank.x, fromTank.y);
    const cx = hb.x + hb.w / 2;
    const cy = hb.y + hb.h / 2;
    const [dx, dy] = DIR_VEC[fromTank.dir];
    const offset = TANK_SIZE / 2 + BULLET_R + 2;
    bullets.push({
      x: cx + dx * offset,
      y: cy + dy * offset,
      vx: dx * BULLET_SPEED,
      vy: dy * BULLET_SPEED,
      from: fromPlayer ? "p" : "e",
    });
  }

  function updateEnemyAI(e, now, dt) {
    if (!e.alive) return;
    e.aiTick += dt;
    const phb = player.alive ? tankHitbox(player.x, player.y) : null;
    let shootChance = false;

    if (phb) {
      const ehb = tankHitbox(e.x, e.y);
      const alignedH =
        Math.abs(ehb.y + ehb.h / 2 - (phb.y + phb.h / 2)) < 8 &&
        ((e.dir === DIR.LEFT && ehb.x > phb.x) || (e.dir === DIR.RIGHT && ehb.x < phb.x));
      const alignedV =
        Math.abs(ehb.x + ehb.w / 2 - (phb.x + phb.w / 2)) < 8 &&
        ((e.dir === DIR.UP && ehb.y > phb.y) || (e.dir === DIR.DOWN && ehb.y < phb.y));
      if (alignedH || alignedV) shootChance = true;
    }

    if (shootChance && Math.random() < 0.04 * (dt / 16.67)) {
      fireBullet(e, false);
    }

    if (e.aiTick < 400 + Math.random() * 500) return;
    e.aiTick = 0;

    if (phb && Math.random() < 0.55) {
      const ehb = tankHitbox(e.x, e.y);
      const pc = phb.x + phb.w / 2;
      const ec = ehb.x + ehb.w / 2;
      const pr = phb.y + phb.h / 2;
      const er = ehb.y + ehb.h / 2;
      if (Math.abs(ec - pc) > Math.abs(er - pr)) {
        e.dir = ec > pc ? DIR.LEFT : DIR.RIGHT;
      } else {
        e.dir = er > pr ? DIR.UP : DIR.DOWN;
      }
    } else {
      e.dir = (Math.random() * 4) | 0;
    }
  }

  function stepBullets(dt) {
    const survivors = [];
    for (const b of bullets) {
      b.x += b.vx * (dt / 1000);
      b.y += b.vy * (dt / 1000);
      if (b.x < 0 || b.y < 0 || b.x > W || b.y > H) continue;

      let died = false;
      const br = { x: b.x - BULLET_R, y: b.y - BULLET_R, w: BULLET_R * 2, h: BULLET_R * 2 };

      const c = Math.floor(b.x / TILE);
      const r = Math.floor(b.y / TILE);
      if (c >= 0 && r >= 0 && c < COLS && r < ROWS) {
        const cell = grid[r][c];
        if (cell === CELL.STEEL) {
          died = true;
        } else if (cell === CELL.BRICK) {
          destroyBrickAtPixel(b.x, b.y);
          died = true;
        }
      }
      if (died) continue;

      if (b.from === "e" && player.alive) {
        const phb = tankHitbox(player.x, player.y);
        if (performance.now() >= player.spawnSafeUntil && rectsOverlap(br, phb)) {
          player.alive = false;
          lives--;
          died = true;
          if (lives > 0) {
            player = createPlayer();
          } else {
            gameOver = true;
            showOverlay("游戏结束", "所有生命已用尽。按 Enter 或点击重新开始");
          }
        }
      } else if (b.from === "p") {
        for (const e of enemies) {
          if (!e.alive) continue;
          const ehb = tankHitbox(e.x, e.y);
          if (rectsOverlap(br, ehb)) {
            e.alive = false;
            died = true;
            score += 100;
            break;
          }
        }
      }

      if (!died) survivors.push(b);
    }
    bullets = survivors;
  }

  function checkLevelProgress() {
    const aliveE = enemies.some((e) => e.alive);
    if (!aliveE && enemySpawnQueue === 0) {
      level++;
      score += 500;
      resetLevel();
    }
  }

  function showOverlay(title, msg) {
    overlayTitle.textContent = title;
    overlayMsg.textContent = msg;
    overlay.classList.remove("hidden");
    pausedOverlay = true;
  }

  let last = performance.now();

  function drawMap() {
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const x = c * TILE;
        const y = r * TILE;
        const cell = grid[r][c];
        if (cell === CELL.EMPTY) {
          ctx.fillStyle = "#0a0a0c";
          ctx.fillRect(x, y, TILE, TILE);
          if ((c + r) % 2 === 0) {
            ctx.fillStyle = "rgba(255,255,255,0.02)";
            ctx.fillRect(x, y, TILE, TILE);
          }
        } else if (cell === CELL.BRICK) {
          ctx.fillStyle = "#3d2010";
          ctx.fillRect(x, y, TILE, TILE);
          ctx.strokeStyle = "#6b3a1e";
          ctx.lineWidth = 1;
          for (let i = 0; i < 4; i++) {
            for (let j = 0; j < 4; j++) {
              ctx.strokeRect(x + (i * TILE) / 4, y + (j * TILE) / 4, TILE / 4, TILE / 4);
            }
          }
        } else if (cell === CELL.STEEL) {
          ctx.fillStyle = "#4a5568";
          ctx.fillRect(x, y, TILE, TILE);
          ctx.fillStyle = "#718096";
          ctx.fillRect(x + 4, y + 4, TILE - 8, TILE - 8);
          ctx.strokeStyle = "#2d3748";
          ctx.strokeRect(x + 4, y + 4, TILE - 8, TILE - 8);
        }
      }
    }
  }

  function drawTank(x, y, dir, color, treadColor) {
    const hb = tankHitbox(x, y);
    ctx.save();
    ctx.translate(hb.x + hb.w / 2, hb.y + hb.h / 2);
    ctx.rotate((dir * Math.PI) / 2);
    ctx.fillStyle = treadColor;
    ctx.fillRect(-14, -12, 8, 24);
    ctx.fillRect(6, -12, 8, 24);
    ctx.fillStyle = color;
    ctx.fillRect(-10, -10, 20, 20);
    ctx.fillStyle = "#1a1a1e";
    ctx.fillRect(0, 0, 12, 4);
    ctx.restore();
  }

  function drawPlayerFlash(now) {
    if (now < player.spawnSafeUntil && Math.floor(now / 120) % 2 === 0) return;
    drawTank(player.x, player.y, player.dir, "#3fb950", "#2d5a3d");
  }

  function loop(now) {
    const rawDt = now - last;
    last = now;
    const dt = Math.min(rawDt, 50);

    if (!gameOver && !pausedOverlay) {
      trySpawnEnemy(now);

      let px = player.x;
      let py = player.y;
      let pdir = player.dir;
      let moved = false;
      if (player.alive) {
        if (input.up) {
          pdir = DIR.UP;
          moved = true;
        } else if (input.down) {
          pdir = DIR.DOWN;
          moved = true;
        } else if (input.left) {
          pdir = DIR.LEFT;
          moved = true;
        } else if (input.right) {
          pdir = DIR.RIGHT;
          moved = true;
        }
        player.dir = pdir;
        if (moved) moveTank(player, dt);
      }

      if (input.fire && player.alive) {
        fireBullet(player, true);
      }

      for (const e of enemies) {
        updateEnemyAI(e, now, dt);
        moveTank(e, dt);
      }

      stepBullets(dt);
      checkLevelProgress();
    }

    elScore.textContent = "得分: " + score;
    elLives.textContent = "生命: " + lives;
    elLevel.textContent = "关卡: " + level;

    ctx.clearRect(0, 0, W, H);
    drawMap();
    if (player.alive) drawPlayerFlash(now);
    for (const e of enemies) {
      if (e.alive) drawTank(e.x, e.y, e.dir, "#e5534b", "#6b2d28");
    }
    for (const b of bullets) {
      ctx.fillStyle = b.from === "p" ? "#79c0ff" : "#ffa657";
      ctx.beginPath();
      ctx.arc(b.x, b.y, BULLET_R, 0, Math.PI * 2);
      ctx.fill();
    }

    requestAnimationFrame(loop);
  }

  function onKeyDown(e) {
    applyKeyCode(e.code, true);
    if (
      e.code === "Space" ||
      e.code === "ArrowUp" ||
      e.code === "ArrowDown" ||
      e.code === "ArrowLeft" ||
      e.code === "ArrowRight"
    ) {
      e.preventDefault();
    }
    if (gameOver && (e.key === "Enter" || e.key === "r" || e.key === "R")) {
      fullRestart();
    }
    if (pausedOverlay && !gameOver && e.key === "Enter") {
      overlay.classList.add("hidden");
      pausedOverlay = false;
    }
  }

  function onKeyUp(e) {
    applyKeyCode(e.code, false);
  }

  document.addEventListener("keydown", onKeyDown);
  document.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", clearInput);

  canvas.addEventListener("pointerdown", () => {
    canvas.focus({ preventScroll: true });
  });

  btnRestart.addEventListener("click", () => {
    fullRestart();
  });

  requestAnimationFrame(loop);
})();
