(() => {
  "use strict";

  const WIDTH = 960;
  const HEIGHT = 640;
  const CONFIG = Object.freeze({
    mission: { duration: 120, target: 5, maxCargo: 3, scorePerRescue: 250 },
    loop: { fixedStepSeconds: 1 / 60, maxFrameDeltaSeconds: 0.1 },
    world: { boatMinX: 24, boatMaxInsetX: 24, boatMinY: 42, boatMaxInsetY: 25, debrisCullMargin: 52 },
    swimmer: { radius: 10, driftFactor: 0.13, minX: 30, maxInsetX: 30, minY: 45, maxInsetY: 34 },
    current: { initialX: 18, initialY: 8, shiftInterval: 15, shiftBlendSeconds: 4.2, baseSpeedMin: 22, baseSpeedMax: 52, warningSeconds: 3, riptideMultiplier: 2 },
    boat: {
      startX: 480, startY: 380, startAngle: -0.4, radius: 14, maxForwardSpeed: 245, maxReverseSpeed: 92,
      forwardThrust: 275, reverseThrust: 190, forwardDrag: 0.34, lateralDrag: 2.2,
      cargoMass: 0.16, cargoForwardDrag: 0.09, cargoLateralDrag: 0.12, steeringRate: 2.15,
      steeringMinGrip: 0.25, steeringSpeedReference: 150, steeringExtraGrip: 0.85, reverseSteerThreshold: -8,
      hullStart: 100, reefDamage: 12, reefDamageSpeed: 70, reefRestitution: 0.45, boundaryBounce: 0.22,
    },
    dock: { x: 88, y: 514, radius: 49, buffer: 78, repairPerSecond: 8, comboRepair: 15, comboMultiplier: 1.5 },
    whirlpool: { x: 790, y: 355, radius: 150, boatPull: 145, debrisPull: 90, swirlFactor: 0.18 },
    debris: {
      initialDelay: 2.5, maxCount: 9, spawnBaseSeconds: 3.8, spawnJitterSeconds: 2.5,
      hullDamage: 20, invulnerabilitySeconds: 0.2, restitution: 0.58,
      spawnOffset: 32, crateRadius: 14, buoyRadius: 12, logRadius: 19, logMass: 0.65, heavyMass: 0.9,
      currentDrift: 0.68, spinRange: 1.4, responseRate: 1.4, edgeSpawnInset: 55,
    },
    storm: {
      stageSeconds: 30, currentPerStage: 0.16, spawnRatePerStage: 0.18, laneWidthPerStage: 0.12,
      rainCount: 135, rainBaseSpeed: 430, rainSpeedPerStage: 65,
      lightningMinSeconds: 12, lightningJitterSeconds: 12, flashSeconds: 0.32,
      lightningPerStage: 0.15, stageShakeFactor: 0.4, shakeDuration: 0.42, shakeStrength: 9, fogCount: 4,
    },
    effects: {
      impactParticles: 12, impactLifeMin: 0.28, impactLifeJitter: 0.35, impactSpeedMin: 35, impactSpeedJitter: 100,
      maxFoamSpeed: 28, wakeLife: 0.8, wakeSpeedScale: 180, wakeSpawnRate: 12, wakeOffset: 24, wakeSpread: 12,
      wakeRadiusMin: 2, wakeRadiusJitter: 4, particleDrag: 2.2,
    },
    hud: { lowTimeWarningSeconds: 20 },
    audio: { masterVolume: 0.22, engineVolume: 0.045, splashInterval: 2.8, muted: false },
    records: { scoreKey: "bluewater-rescue-high-score", rescuesKey: "bluewater-rescue-best-rescues" },
    indicator: { edgeMargin: 38, sightRadius: 290, dockPromptOffset: 48 },
  });
  const canvas = document.querySelector("#game");
  const ctx = canvas.getContext("2d");
  const liveRegion = document.querySelector("#screen-reader-status");
  const STATES = Object.freeze({ MENU: "MENU", PLAYING: "PLAYING", PAUSED: "PAUSED", GAMEOVER: "GAMEOVER" });
  const keys = new Set();
  const clickTargets = [];

  let state = STATES.MENU;
  let lastFrame = 0;
  let accumulator = 0;
  let screenScale = 1;
  let shiftRemaining = CONFIG.current.shiftInterval;
  let shiftBlend = 0;
  let shiftFrom = { x: CONFIG.current.initialX, y: CONFIG.current.initialY };
  let shiftTo = { x: CONFIG.current.initialX, y: CONFIG.current.initialY };
  let current = { x: CONFIG.current.initialX, y: CONFIG.current.initialY };
  let seaTime = 0;
  let invulnerability = 0;
  let cargoCount = 0;
  let rescued = 0;
  let score = 0;
  let hullHealth = CONFIG.boat.hullStart;
  let missionTime = CONFIG.mission.duration;
  let debrisSpawnRemaining = CONFIG.debris.initialDelay;
  let missionElapsed = 0;
  let stormLevel = 0;
  let lightningRemaining = CONFIG.storm.lightningMinSeconds + CONFIG.storm.lightningJitterSeconds / 2;
  let lightningFlash = 0;
  let cameraShakeTime = 0;
  let cameraShakeDuration = 0;
  let cameraShakeStrength = 0;
  let waveSplashTimer = 0;
  let comboFlashTimer = 0;
  let deliveryMultiplier = 1;
  let newRecord = false;
  let muted = CONFIG.audio.muted;
  let audioContext = null;
  let masterGain = null;
  let engineOscillator = null;
  let engineGain = null;
  let audioSplashGain = null;
  let bestRecords = loadRecords();
  let won = false;

  const MISSION_TARGET = CONFIG.mission.target;
  const MAX_CARGO = CONFIG.mission.maxCargo;
  const dock = { ...CONFIG.dock };
  const whirlpool = { ...CONFIG.whirlpool };
  const boat = { x: CONFIG.boat.startX, y: CONFIG.boat.startY, angle: CONFIG.boat.startAngle, vx: 0, vy: 0, throttle: 0, radius: CONFIG.boat.radius };
  const foam = [];
  const impactParticles = [];
  const flowMarks = [];
  const rainParticles = [];
  const fogBanks = [];
  const swimmers = [];
  const debris = [];
  const reefs = [
    { x: 390, y: 166, r: 28 },
    { x: 590, y: 365, r: 35 },
    { x: 282, y: 397, r: 25 },
  ];
  const riptides = [
    { x: 70, y: 286, width: 820, baseWidth: 820, height: 54, angle: -0.09 },
    { x: 480, y: 70, width: 650, baseWidth: 650, height: 42, angle: 0.56 },
  ];

  class Swimmer {
    constructor(x, y) {
      this.x = x;
      this.y = y;
      this.radius = CONFIG.swimmer.radius;
      this.phase = Math.random() * Math.PI * 2;
    }

    update(dt) {
      const flow = currentAt(this.x, this.y);
      this.x = Math.max(CONFIG.swimmer.minX, Math.min(WIDTH - CONFIG.swimmer.maxInsetX, this.x + flow.x * CONFIG.swimmer.driftFactor * dt));
      this.y = Math.max(CONFIG.swimmer.minY, Math.min(HEIGHT - CONFIG.swimmer.maxInsetY, this.y + flow.y * CONFIG.swimmer.driftFactor * dt));
    }
  }

  class Debris {
    constructor(x, y, kind) {
      this.x = x;
      this.y = y;
      this.kind = kind;
      this.radius = kind === "crate" ? CONFIG.debris.crateRadius : kind === "buoy" ? CONFIG.debris.buoyRadius : CONFIG.debris.logRadius;
      this.mass = kind === "log" ? CONFIG.debris.logMass : CONFIG.debris.heavyMass;
      this.angle = Math.random() * Math.PI * 2;
      this.spin = (Math.random() - 0.5) * CONFIG.debris.spinRange;
      this.vx = current.x * CONFIG.debris.currentDrift;
      this.vy = current.y * CONFIG.debris.currentDrift;
    }

    update(dt) {
      const flow = currentAt(this.x, this.y);
      const blend = Math.min(1, dt * CONFIG.debris.responseRate);
      this.vx += (flow.x * CONFIG.debris.currentDrift - this.vx) * blend;
      this.vy += (flow.y * CONFIG.debris.currentDrift - this.vy) * blend;
      applyWhirlpoolPull(this, dt, CONFIG.whirlpool.debrisPull);
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.angle += this.spin * dt;
    }
  }

  function resizeCanvas() {
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(WIDTH * pixelRatio);
    canvas.height = Math.round(HEIGHT * pixelRatio);
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    screenScale = canvas.getBoundingClientRect().width / WIDTH || 1;
  }

  function loadRecords() {
    try {
      return {
        score: Number(localStorage.getItem(CONFIG.records.scoreKey)) || 0,
        rescues: Number(localStorage.getItem(CONFIG.records.rescuesKey)) || 0,
      };
    } catch {
      return { score: 0, rescues: 0 };
    }
  }

  function persistRecords() {
    newRecord = score > bestRecords.score || rescued > bestRecords.rescues;
    bestRecords = {
      score: Math.max(bestRecords.score, score),
      rescues: Math.max(bestRecords.rescues, rescued),
    };
    try {
      localStorage.setItem(CONFIG.records.scoreKey, String(bestRecords.score));
      localStorage.setItem(CONFIG.records.rescuesKey, String(bestRecords.rescues));
    } catch {
      newRecord = false;
    }
  }

  function resetGame() {
    boat.x = CONFIG.boat.startX;
    boat.y = CONFIG.boat.startY;
    boat.angle = CONFIG.boat.startAngle;
    boat.vx = 0;
    boat.vy = 0;
    boat.throttle = 0;
    foam.length = 0;
    seedSwimmers();
    debris.length = 0;
    impactParticles.length = 0;
    cargoCount = 0;
    rescued = 0;
    score = 0;
    hullHealth = CONFIG.boat.hullStart;
    missionTime = CONFIG.mission.duration;
    debrisSpawnRemaining = CONFIG.debris.initialDelay;
    missionElapsed = 0;
    stormLevel = 0;
    lightningRemaining = CONFIG.storm.lightningMinSeconds + Math.random() * CONFIG.storm.lightningJitterSeconds;
    lightningFlash = 0;
    cameraShakeTime = 0;
    comboFlashTimer = 0;
    deliveryMultiplier = 1;
    newRecord = false;
    shiftRemaining = CONFIG.current.shiftInterval;
    shiftBlend = 0;
    current = { x: CONFIG.current.initialX, y: CONFIG.current.initialY };
    shiftFrom = { ...current };
    shiftTo = { ...current };
    riptides.forEach((lane) => { lane.width = lane.baseWidth; });
    invulnerability = 0;
    won = false;
    state = STATES.PLAYING;
    liveRegion.textContent = "Rescue mission started. Collect swimmers, then return to harbor to offload them.";
    canvas.focus();
  }

  function startGame() {
    initializeAudio();
    if (state === STATES.MENU || state === STATES.GAMEOVER) resetGame();
    else if (state === STATES.PAUSED) {
      state = STATES.PLAYING;
      liveRegion.textContent = "Mission resumed.";
    }
  }

  function endGame(success) {
    won = success;
    state = STATES.GAMEOVER;
    persistRecords();
    liveRegion.textContent = success ? "Mission complete. Five survivors safely delivered." : "Mission over. The rescue boat can no longer continue.";
  }

  function randomCurrent() {
    const angle = Math.random() * Math.PI * 2;
    const speed = CONFIG.current.baseSpeedMin + Math.random() * (CONFIG.current.baseSpeedMax - CONFIG.current.baseSpeedMin);
    return { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed };
  }

  function currentAt(x, y) {
    let multiplier = 1;
    for (const lane of riptides) {
      const dx = x - lane.x;
      const dy = y - lane.y;
      const along = dx * Math.cos(lane.angle) + dy * Math.sin(lane.angle);
      const across = -dx * Math.sin(lane.angle) + dy * Math.cos(lane.angle);
      const width = lane.baseWidth * (1 + stormLevel * CONFIG.storm.laneWidthPerStage);
      if (Math.abs(along) < width / 2 && Math.abs(across) < lane.height / 2) multiplier = CONFIG.current.riptideMultiplier;
    }
    const stormScale = 1 + stormLevel * CONFIG.storm.currentPerStage;
    return { x: current.x * multiplier * stormScale, y: current.y * multiplier * stormScale };
  }

  function applyWhirlpoolPull(entity, dt, strength) {
    const dx = whirlpool.x - entity.x;
    const dy = whirlpool.y - entity.y;
    const distance = Math.hypot(dx, dy);
    if (distance >= whirlpool.radius || distance === 0) return;
    const influence = 1 - distance / whirlpool.radius;
    const pull = strength * influence;
    entity.vx += (dx / distance * pull - dy / distance * pull * whirlpool.swirlFactor) * dt;
    entity.vy += (dy / distance * pull + dx / distance * pull * whirlpool.swirlFactor) * dt;
  }

  function damageHull(amount, invulnerabilityTime = 0.2) {
    if (invulnerability > 0) return;
    hullHealth = Math.max(0, hullHealth - amount);
    invulnerability = invulnerabilityTime;
    playSound("collision");
    if (amount >= CONFIG.debris.hullDamage) triggerCameraShake(CONFIG.storm.shakeStrength * 0.65, 0.22);
    if (hullHealth <= 0) endGame(false);
  }

  function triggerCameraShake(strength, duration) {
    cameraShakeStrength = Math.max(cameraShakeStrength, strength);
    cameraShakeDuration = Math.max(cameraShakeDuration, duration);
    cameraShakeTime = Math.max(cameraShakeTime, duration);
  }

  function seedStormVisuals() {
    for (let index = 0; index < CONFIG.storm.rainCount; index += 1) {
      rainParticles.push({ x: Math.random() * WIDTH, y: Math.random() * HEIGHT, length: 7 + Math.random() * 10, speed: 0.75 + Math.random() * 0.55 });
    }
    for (let index = 0; index < CONFIG.storm.fogCount; index += 1) {
      fogBanks.push({
        x: Math.random() * WIDTH,
        y: 55 + Math.random() * 330,
        width: 150 + Math.random() * 160,
        height: 35 + Math.random() * 34,
        speed: 5 + Math.random() * 9,
        opacity: 0.07 + Math.random() * 0.045,
      });
    }
  }

  function updateStormVisuals(dt) {
    cameraShakeTime = Math.max(0, cameraShakeTime - dt);
    if (cameraShakeTime === 0) cameraShakeStrength = 0;
    lightningFlash = Math.max(0, lightningFlash - dt);
    for (const particle of rainParticles) {
      const windLean = current.x * 0.16;
      particle.x += (windLean + current.y * 0.015) * dt;
      particle.y += (CONFIG.storm.rainBaseSpeed + stormLevel * CONFIG.storm.rainSpeedPerStage) * particle.speed * dt;
      if (particle.y > HEIGHT + 18) {
        particle.y = -18;
        particle.x = Math.random() * WIDTH;
      }
      if (particle.x < -20) particle.x = WIDTH + 20;
      if (particle.x > WIDTH + 20) particle.x = -20;
    }
    for (const bank of fogBanks) {
      bank.x += (bank.speed + current.x * 0.035) * dt;
      bank.y += current.y * 0.008 * dt;
      if (bank.x - bank.width > WIDTH + 50) {
        bank.x = -bank.width - 50;
        bank.y = 45 + Math.random() * 345;
      }
    }
  }

  function initializeAudio() {
    if (audioContext) {
      if (audioContext.state === "suspended") audioContext.resume();
      return;
    }
    const AudioConstructor = window.AudioContext || window.webkitAudioContext;
    if (!AudioConstructor) return;
    try {
      audioContext = new AudioConstructor();
      masterGain = audioContext.createGain();
      masterGain.gain.value = muted ? 0 : CONFIG.audio.masterVolume;
      masterGain.connect(audioContext.destination);
      engineOscillator = audioContext.createOscillator();
      engineOscillator.type = "sawtooth";
      engineOscillator.frequency.value = 42;
      engineGain = audioContext.createGain();
      engineGain.gain.value = 0;
      engineOscillator.connect(engineGain);
      engineGain.connect(masterGain);
      engineOscillator.start();
      audioSplashGain = audioContext.createGain();
      audioSplashGain.gain.value = 1;
      audioSplashGain.connect(masterGain);
    } catch {
      audioContext = null;
    }
  }

  function setMuted(value) {
    muted = value;
    if (masterGain && audioContext) {
      masterGain.gain.setTargetAtTime(muted ? 0 : CONFIG.audio.masterVolume, audioContext.currentTime, 0.04);
    }
    liveRegion.textContent = muted ? "Sound muted." : "Sound enabled.";
  }

  function updateAudio(dt) {
    if (!audioContext || !engineGain) return;
    const speed = Math.hypot(boat.vx, boat.vy);
    const targetGain = state === STATES.PLAYING ? CONFIG.audio.engineVolume * (0.25 + Math.abs(boat.throttle) * 0.65 + Math.min(speed / 180, 0.35)) : 0;
    engineGain.gain.setTargetAtTime(muted ? 0 : targetGain, audioContext.currentTime, 0.12);
    engineOscillator.frequency.setTargetAtTime(38 + speed * 0.16 + Math.abs(boat.throttle) * 15, audioContext.currentTime, 0.08);
    if (state !== STATES.PLAYING || speed < 45) {
      waveSplashTimer = 0;
      return;
    }
    waveSplashTimer -= dt;
    if (waveSplashTimer <= 0) {
      playSound("splash");
      waveSplashTimer = CONFIG.audio.splashInterval;
    }
  }

  function noiseBurst(duration, cutoff, volume) {
    if (!audioContext || muted) return;
    const sampleRate = audioContext.sampleRate;
    const buffer = audioContext.createBuffer(1, Math.ceil(sampleRate * duration), sampleRate);
    const samples = buffer.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) samples[index] = (Math.random() * 2 - 1) * (1 - index / samples.length);
    const source = audioContext.createBufferSource();
    const filter = audioContext.createBiquadFilter();
    const envelope = audioContext.createGain();
    const now = audioContext.currentTime;
    source.buffer = buffer;
    filter.type = "lowpass";
    filter.frequency.value = cutoff;
    envelope.gain.setValueAtTime(volume, now);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + duration);
    source.connect(filter);
    filter.connect(envelope);
    envelope.connect(audioSplashGain || masterGain);
    source.start(now);
    source.stop(now + duration);
  }

  function playSound(effect) {
    if (!audioContext || muted || !masterGain) return;
    const now = audioContext.currentTime;
    if (effect === "rescue") {
      for (const [offset, frequency] of [[0, 660], [0.09, 880], [0.18, 1100]]) {
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.linearRampToValueAtTime(0.12, now + offset + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.22);
        oscillator.connect(gain);
        gain.connect(masterGain);
        oscillator.start(now + offset);
        oscillator.stop(now + offset + 0.23);
      }
    } else if (effect === "collision") {
      noiseBurst(0.18, 420, 0.42);
    } else if (effect === "splash") {
      noiseBurst(0.22, 1050, 0.14);
    } else if (effect === "thunder") {
      noiseBurst(0.95, 190, 0.42);
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(58, now);
      oscillator.frequency.exponentialRampToValueAtTime(31, now + 0.8);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.2, now + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.82);
      oscillator.connect(gain);
      gain.connect(masterGain);
      oscillator.start(now);
      oscillator.stop(now + 0.84);
    }
  }

  function spawnImpact(x, y, wood = false) {
    const colors = wood ? ["#bd8250", "#e2b474", "#f6d79a"] : ["#f6d79a", "#e9f4e3", "#ff9861"];
    for (let index = 0; index < CONFIG.effects.impactParticles; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = CONFIG.effects.impactSpeedMin + Math.random() * CONFIG.effects.impactSpeedJitter;
      impactParticles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: CONFIG.effects.impactLifeMin + Math.random() * CONFIG.effects.impactLifeJitter,
        maxLife: CONFIG.effects.impactLifeMin + CONFIG.effects.impactLifeJitter,
        size: 1.5 + Math.random() * 3,
        color: colors[Math.floor(Math.random() * colors.length)],
      });
    }
  }

  function spawnDebris() {
    const horizontal = Math.abs(current.x) >= Math.abs(current.y);
    let x;
    let y;
    if (horizontal) {
      x = current.x >= 0 ? -CONFIG.debris.spawnOffset : WIDTH + CONFIG.debris.spawnOffset;
      y = CONFIG.debris.edgeSpawnInset + Math.random() * (HEIGHT - CONFIG.debris.edgeSpawnInset * 2);
    } else {
      x = CONFIG.debris.edgeSpawnInset + Math.random() * (WIDTH - CONFIG.debris.edgeSpawnInset * 2);
      y = current.y >= 0 ? -CONFIG.debris.spawnOffset : HEIGHT + CONFIG.debris.spawnOffset;
    }
    const kinds = ["log", "crate", "buoy"];
    debris.push(new Debris(x, y, kinds[Math.floor(Math.random() * kinds.length)]));
  }

  function update(dt) {
    seaTime += dt;
    updateFlow(dt);
    updateStormVisuals(dt);
    updateAudio(dt);
    if (state !== STATES.PLAYING) return;

    missionTime -= dt;
    missionElapsed += dt;
    if (missionTime <= 0) {
      missionTime = 0;
      endGame(false);
      return;
    }

    const nextStormLevel = Math.floor(missionElapsed / CONFIG.storm.stageSeconds);
    if (nextStormLevel > stormLevel) {
      stormLevel = nextStormLevel;
      riptides.forEach((lane) => { lane.width = lane.baseWidth * (1 + stormLevel * CONFIG.storm.laneWidthPerStage); });
      liveRegion.textContent = `Storm intensity rising. Level ${stormLevel + 1}.`;
      triggerCameraShake(CONFIG.storm.shakeStrength * CONFIG.storm.stageShakeFactor, 0.3);
      playSound("thunder");
    }

    lightningRemaining -= dt;
    if (lightningRemaining <= 0) {
      lightningFlash = CONFIG.storm.flashSeconds;
      lightningRemaining = (CONFIG.storm.lightningMinSeconds + Math.random() * CONFIG.storm.lightningJitterSeconds) / (1 + stormLevel * CONFIG.storm.lightningPerStage);
      triggerCameraShake(CONFIG.storm.shakeStrength, CONFIG.storm.shakeDuration);
      playSound("thunder");
    }
    comboFlashTimer = Math.max(0, comboFlashTimer - dt);

    invulnerability = Math.max(0, invulnerability - dt);
    shiftRemaining -= dt;
    if (shiftRemaining <= 0) {
      shiftFrom = { ...current };
      shiftTo = randomCurrent();
      shiftBlend = 0;
      shiftRemaining = CONFIG.current.shiftInterval;
      liveRegion.textContent = "Wind shift. Water current changing direction.";
    }
    if (shiftBlend < 1) {
      shiftBlend = Math.min(1, shiftBlend + dt / CONFIG.current.shiftBlendSeconds);
      const smooth = shiftBlend * shiftBlend * (3 - 2 * shiftBlend);
      current.x = shiftFrom.x + (shiftTo.x - shiftFrom.x) * smooth;
      current.y = shiftFrom.y + (shiftTo.y - shiftFrom.y) * smooth;
    }

    const forwardX = Math.sin(boat.angle);
    const forwardY = -Math.cos(boat.angle);
    const sideX = Math.cos(boat.angle);
    const sideY = Math.sin(boat.angle);
    const forwardSpeed = boat.vx * forwardX + boat.vy * forwardY;
    const throttleInput = Number(keys.has("w") || keys.has("arrowup")) - Number(keys.has("s") || keys.has("arrowdown"));
    const steerInput = Number(keys.has("d") || keys.has("arrowright")) - Number(keys.has("a") || keys.has("arrowleft"));
    const boatMass = 1 + cargoCount * CONFIG.boat.cargoMass;

    boat.throttle = throttleInput;
    const steeringGrip = (CONFIG.boat.steeringMinGrip + Math.min(Math.abs(forwardSpeed) / CONFIG.boat.steeringSpeedReference, 1) * CONFIG.boat.steeringExtraGrip) / boatMass;
    boat.angle += steerInput * steeringGrip * (forwardSpeed < CONFIG.boat.reverseSteerThreshold ? -1 : 1) * dt * CONFIG.boat.steeringRate;

    let longitudinal = boat.vx * forwardX + boat.vy * forwardY;
    let lateral = boat.vx * sideX + boat.vy * sideY;
    longitudinal *= Math.exp(-(CONFIG.boat.forwardDrag + cargoCount * CONFIG.boat.cargoForwardDrag) * dt);
    lateral *= Math.exp(-(CONFIG.boat.lateralDrag + cargoCount * CONFIG.boat.cargoLateralDrag) * dt);
    longitudinal += throttleInput * (throttleInput < 0 ? CONFIG.boat.reverseThrust : CONFIG.boat.forwardThrust) / boatMass * dt;
    longitudinal = Math.max(-CONFIG.boat.maxReverseSpeed, Math.min(CONFIG.boat.maxForwardSpeed / boatMass, longitudinal));
    boat.vx = forwardX * longitudinal + sideX * lateral;
    boat.vy = forwardY * longitudinal + sideY * lateral;

    const flow = currentAt(boat.x, boat.y);
    boat.vx += flow.x * dt;
    boat.vy += flow.y * dt;
    applyWhirlpoolPull(boat, dt, CONFIG.whirlpool.boatPull);
    boat.x += boat.vx * dt;
    boat.y += boat.vy * dt;

    if (boat.x < CONFIG.world.boatMinX || boat.x > WIDTH - CONFIG.world.boatMaxInsetX) {
      boat.x = Math.max(CONFIG.world.boatMinX, Math.min(WIDTH - CONFIG.world.boatMaxInsetX, boat.x));
      boat.vx *= -CONFIG.boat.boundaryBounce;
    }
    if (boat.y < CONFIG.world.boatMinY || boat.y > HEIGHT - CONFIG.world.boatMaxInsetY) {
      boat.y = Math.max(CONFIG.world.boatMinY, Math.min(HEIGHT - CONFIG.world.boatMaxInsetY, boat.y));
      boat.vy *= -CONFIG.boat.boundaryBounce;
    }

    for (const reef of reefs) {
      const dx = boat.x - reef.x;
      const dy = boat.y - reef.y;
      const distance = Math.hypot(dx, dy);
      const collisionRadius = reef.r + boat.radius;
      if (distance >= collisionRadius) continue;
      const nx = dx / (distance || 1);
      const ny = dy / (distance || 1);
      boat.x = reef.x + nx * collisionRadius;
      boat.y = reef.y + ny * collisionRadius;
      const approach = boat.vx * nx + boat.vy * ny;
      if (approach < 0) {
        const impact = -approach;
        boat.vx -= (1 + CONFIG.boat.reefRestitution) * approach * nx;
        boat.vy -= (1 + CONFIG.boat.reefRestitution) * approach * ny;
        if (impact > CONFIG.boat.reefDamageSpeed && invulnerability <= 0) {
          triggerCameraShake(CONFIG.storm.shakeStrength * 0.6, 0.24);
          spawnImpact(boat.x - nx * boat.radius, boat.y - ny * boat.radius);
          damageHull(CONFIG.boat.reefDamage);
          if (state !== STATES.PLAYING) return;
        }
      }
    }

    for (let index = debris.length - 1; index >= 0; index -= 1) {
      const obstacle = debris[index];
      obstacle.update(dt);
      if (obstacle.x < -CONFIG.world.debrisCullMargin || obstacle.x > WIDTH + CONFIG.world.debrisCullMargin || obstacle.y < -CONFIG.world.debrisCullMargin || obstacle.y > HEIGHT + CONFIG.world.debrisCullMargin) {
        debris.splice(index, 1);
        continue;
      }
      if (Math.hypot(obstacle.x - dock.x, obstacle.y - dock.y) < dock.buffer) {
        debris.splice(index, 1);
        continue;
      }

      const dx = boat.x - obstacle.x;
      const dy = boat.y - obstacle.y;
      const distance = Math.hypot(dx, dy);
      const collisionRadius = boat.radius + obstacle.radius;
      if (distance >= collisionRadius) continue;
      const nx = dx / (distance || 1);
      const ny = dy / (distance || 1);
      boat.x = obstacle.x + nx * collisionRadius;
      boat.y = obstacle.y + ny * collisionRadius;
      const relativeX = boat.vx - obstacle.vx;
      const relativeY = boat.vy - obstacle.vy;
      const approach = relativeX * nx + relativeY * ny;
      if (approach < 0) {
        const impulse = -(1 + CONFIG.debris.restitution) * approach / (1 / boatMass + 1 / obstacle.mass);
        boat.vx += impulse / boatMass * nx;
        boat.vy += impulse / boatMass * ny;
        obstacle.vx -= impulse / obstacle.mass * nx;
        obstacle.vy -= impulse / obstacle.mass * ny;
        spawnImpact(boat.x - nx * boat.radius, boat.y - ny * boat.radius, obstacle.kind !== "buoy");
        if (invulnerability <= 0) {
          damageHull(CONFIG.debris.hullDamage, CONFIG.debris.invulnerabilitySeconds);
          if (state !== STATES.PLAYING) return;
        }
      }
    }

    for (let index = swimmers.length - 1; index >= 0; index -= 1) {
      const swimmer = swimmers[index];
      swimmer.update(dt);
      if (cargoCount < MAX_CARGO && Math.hypot(boat.x - swimmer.x, boat.y - swimmer.y) <= boat.radius + swimmer.radius) {
        swimmers.splice(index, 1);
        cargoCount += 1;
        playSound("rescue");
        liveRegion.textContent = `Swimmer aboard. Cargo ${cargoCount} of ${MAX_CARGO}. Return to the harbor dock to offload.`;
      }
    }

    if (Math.hypot(boat.x - dock.x, boat.y - dock.y) <= dock.radius) {
      hullHealth = Math.min(CONFIG.boat.hullStart, hullHealth + CONFIG.dock.repairPerSecond * dt);
      if (cargoCount > 0) {
        const delivered = cargoCount;
        deliveryMultiplier = delivered === MAX_CARGO ? CONFIG.dock.comboMultiplier : 1;
        rescued += delivered;
        score += Math.round(delivered * CONFIG.mission.scorePerRescue * deliveryMultiplier);
        if (delivered === MAX_CARGO) hullHealth = Math.min(CONFIG.boat.hullStart, hullHealth + CONFIG.dock.comboRepair);
        comboFlashTimer = 2.2;
        liveRegion.textContent = `${delivered} swimmer${delivered === 1 ? "" : "s"} safely offloaded${delivered === MAX_CARGO ? ". Triple delivery bonus and hull repair awarded." : "."} Score ${score}.`;
        playSound("rescue");
        cargoCount = 0;
        if (rescued >= MISSION_TARGET) {
          endGame(true);
          return;
        }
      }
    }

    debrisSpawnRemaining -= dt;
    if (debrisSpawnRemaining <= 0) {
      if (debris.length < CONFIG.debris.maxCount) spawnDebris();
      debrisSpawnRemaining = (CONFIG.debris.spawnBaseSeconds + Math.random() * CONFIG.debris.spawnJitterSeconds) / (1 + stormLevel * CONFIG.storm.spawnRatePerStage);
    }

    const speed = Math.hypot(boat.vx, boat.vy);
    if (speed > CONFIG.effects.maxFoamSpeed && Math.random() < Math.min(1, speed / CONFIG.effects.wakeSpeedScale) * dt * CONFIG.effects.wakeSpawnRate) {
      const sternX = boat.x - forwardX * CONFIG.effects.wakeOffset;
      const sternY = boat.y - forwardY * CONFIG.effects.wakeOffset;
      foam.push({ x: sternX + (Math.random() - 0.5) * CONFIG.effects.wakeSpread, y: sternY + (Math.random() - 0.5) * CONFIG.effects.wakeSpread, life: CONFIG.effects.wakeLife, maxLife: CONFIG.effects.wakeLife, radius: CONFIG.effects.wakeRadiusMin + Math.random() * CONFIG.effects.wakeRadiusJitter });
    }
    for (let index = foam.length - 1; index >= 0; index -= 1) {
      const particle = foam[index];
      particle.x -= boat.vx * dt * 0.18;
      particle.y -= boat.vy * dt * 0.18;
      particle.life -= dt;
      if (particle.life <= 0) foam.splice(index, 1);
    }
    for (let index = impactParticles.length - 1; index >= 0; index -= 1) {
      const particle = impactParticles[index];
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vx *= Math.exp(-CONFIG.effects.particleDrag * dt);
      particle.vy *= Math.exp(-CONFIG.effects.particleDrag * dt);
      particle.life -= dt;
      if (particle.life <= 0) impactParticles.splice(index, 1);
    }
  }

  function updateFlow(dt) {
    for (const mark of flowMarks) {
      const velocity = currentAt(mark.x, mark.y);
      mark.x += velocity.x * dt;
      mark.y += velocity.y * dt;
      if (mark.lane !== undefined) {
        const lane = riptides[mark.lane];
        const dx = mark.x - lane.x;
        const dy = mark.y - lane.y;
        const along = dx * Math.cos(lane.angle) + dy * Math.sin(lane.angle);
        const across = -dx * Math.sin(lane.angle) + dy * Math.cos(lane.angle);
        if (Math.abs(along) > lane.width / 2 || Math.abs(across) > lane.height / 2) {
          Object.assign(mark, randomLaneMark(mark.lane));
        }
        continue;
      }
      if (mark.x < -24) mark.x = WIDTH + 24;
      if (mark.x > WIDTH + 24) mark.x = -24;
      if (mark.y < -24) mark.y = HEIGHT + 24;
      if (mark.y > HEIGHT + 24) mark.y = -24;
    }
  }

  function drawWater() {
    const gradient = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
    gradient.addColorStop(0, "#0b2530");
    gradient.addColorStop(0.52, "#10323b");
    gradient.addColorStop(1, "#09232d");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    const depth = ctx.createRadialGradient(510, 325, 50, 510, 325, 580);
    depth.addColorStop(0, "rgba(18, 60, 66, 0.10)");
    depth.addColorStop(1, "rgba(1, 13, 19, 0.48)");
    ctx.fillStyle = depth;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);

    ctx.save();
    ctx.strokeStyle = "rgba(136, 204, 194, 0.075)";
    ctx.lineWidth = 1;
    for (let row = 0; row < 17; row += 1) {
      const y = 44 + row * 37;
      ctx.beginPath();
      for (let x = -20; x <= WIDTH + 20; x += 16) {
        const waveY = y + Math.sin(x * 0.018 + seaTime * 0.48 + row) * 2.4 + Math.sin(x * 0.009 - seaTime * 0.23) * 1.4;
        if (x === -20) ctx.moveTo(x, waveY);
        else ctx.lineTo(x, waveY);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawRiptides() {
    for (const lane of riptides) {
      ctx.save();
      ctx.translate(lane.x, lane.y);
      ctx.rotate(lane.angle);
      ctx.fillStyle = "rgba(179, 226, 218, 0.035)";
      ctx.fillRect(-lane.width / 2, -lane.height / 2, lane.width, lane.height);
      ctx.strokeStyle = "rgba(210, 244, 231, 0.13)";
      ctx.setLineDash([12, 14]);
      ctx.lineWidth = 1;
      ctx.strokeRect(-lane.width / 2, -lane.height / 2, lane.width, lane.height);
      ctx.setLineDash([]);
      ctx.restore();
    }
  }

  function drawFlow() {
    for (const mark of flowMarks) {
      const velocity = currentAt(mark.x, mark.y);
      const speed = Math.hypot(velocity.x, velocity.y);
      if (speed < 1) continue;
      const angle = Math.atan2(velocity.y, velocity.x);
      const inLane = mark.lane !== undefined || Math.hypot(velocity.x, velocity.y) > Math.hypot(current.x, current.y) * 1.5;
      const length = Math.min(18, 5 + speed * 0.19);
      ctx.save();
      ctx.translate(mark.x, mark.y);
      ctx.rotate(angle);
      ctx.globalAlpha = inLane ? 0.32 : 0.17;
      ctx.strokeStyle = inLane ? "#d8f6e8" : "#b3d8d2";
      ctx.lineWidth = inLane ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(-length / 2, 0);
      ctx.lineTo(length / 2, 0);
      ctx.moveTo(length / 2 - 4, -3);
      ctx.lineTo(length / 2, 0);
      ctx.lineTo(length / 2 - 4, 3);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawReefs() {
    for (const reef of reefs) {
      ctx.save();
      ctx.translate(reef.x, reef.y);
      ctx.strokeStyle = "rgba(225, 248, 231, 0.5)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 7]);
      ctx.beginPath();
      ctx.arc(0, 0, reef.r + 10 + Math.sin(seaTime * 2 + reef.x) * 2, 0, Math.PI * 2);
      ctx.setLineDash([]);
      ctx.stroke();
      ctx.fillStyle = "rgba(3, 17, 22, 0.4)";
      ctx.beginPath();
      ctx.ellipse(3, 8, reef.r + 7, reef.r * 0.72 + 5, -0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#294b49";
      ctx.beginPath();
      const points = 10;
      for (let point = 0; point < points; point += 1) {
        const angle = point / points * Math.PI * 2 - Math.PI / 2;
        const variation = 0.76 + (point % 3) * 0.1;
        const x = Math.cos(angle) * reef.r * variation;
        const y = Math.sin(angle) * reef.r * variation;
        if (point === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#637a6d";
      ctx.beginPath();
      ctx.ellipse(-4, -6, reef.r * 0.48, reef.r * 0.22, -0.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawDock() {
    ctx.fillStyle = "rgba(73, 176, 127, 0.055)";
    ctx.beginPath();
    ctx.arc(dock.x, dock.y, dock.buffer, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(116, 224, 153, 0.23)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(dock.x, dock.y, dock.buffer, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "rgba(110, 255, 158, 0.8)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(dock.x, dock.y, dock.radius + Math.sin(seaTime * 2.2) * 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(99, 219, 141, 0.075)";
    ctx.beginPath();
    ctx.arc(dock.x, dock.y, dock.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(2, 13, 17, 0.38)";
    ctx.fillRect(18, 540, 124, 29);
    for (let plank = 0; plank < 6; plank += 1) {
      ctx.fillStyle = plank % 2 ? "#765638" : "#8f6944";
      ctx.fillRect(21 + plank * 19, 537, 18, 24);
      ctx.strokeStyle = "rgba(33, 31, 25, 0.65)";
      ctx.strokeRect(21.5 + plank * 19, 537.5, 17, 23);
    }
    ctx.fillStyle = "#bc9562";
    ctx.fillRect(16, 534, 127, 5);
    ctx.fillStyle = "#5c4934";
    for (const postX of [25, 139]) {
      ctx.fillRect(postX, 532, 5, 39);
      ctx.fillStyle = "#d2b077";
      ctx.fillRect(postX - 2, 530, 9, 4);
      ctx.fillStyle = "#5c4934";
    }

    ctx.fillStyle = "#d9ddd0";
    ctx.beginPath();
    ctx.moveTo(32, 500);
    ctx.lineTo(39, 472);
    ctx.lineTo(57, 472);
    ctx.lineTo(64, 500);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#bf5941";
    ctx.fillRect(36, 477, 24, 5);
    ctx.fillStyle = "#e9eee1";
    ctx.fillRect(42, 484, 14, 7);
    ctx.fillStyle = "#f6d79a";
    ctx.fillRect(46, 485, 6, 5);
    ctx.fillStyle = "#a84e39";
    ctx.beginPath();
    ctx.moveTo(34, 472);
    ctx.lineTo(48, 461);
    ctx.lineTo(62, 472);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#f7d58d";
    ctx.beginPath();
    ctx.arc(48, 470, 3, 0, Math.PI * 2);
    ctx.fill();
    text("HARBOR", 83, 570, 9, "#9fe7b2", 700, "center");
  }

  function drawWhirlpool() {
    const pulse = 1 + Math.sin(seaTime * 2) * 0.025;
    ctx.fillStyle = "rgba(4, 20, 27, 0.24)";
    ctx.beginPath();
    ctx.arc(whirlpool.x, whirlpool.y, whirlpool.radius * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(188, 224, 216, 0.2)";
    ctx.lineWidth = 2;
    for (let ring = 0; ring < 3; ring += 1) {
      ctx.beginPath();
      ctx.arc(whirlpool.x, whirlpool.y, 49 + ring * 31 + Math.sin(seaTime * 1.6 + ring) * 4, seaTime * 0.15 + ring, seaTime * 0.15 + ring + Math.PI * 1.42);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(199, 236, 226, 0.3)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let step = 0; step <= 100; step += 1) {
      const progress = step / 100;
      const radius = whirlpool.radius * 0.88 * (1 - progress);
      const angle = seaTime * 0.45 + progress * Math.PI * 4.5;
      const x = whirlpool.x + Math.cos(angle) * radius;
      const y = whirlpool.y + Math.sin(angle) * radius;
      if (step === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.fillStyle = "rgba(209, 239, 227, 0.65)";
    ctx.beginPath();
    ctx.arc(whirlpool.x, whirlpool.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawSwimmers() {
    for (const swimmer of swimmers) {
      const bob = Math.sin(seaTime * 3.1 + swimmer.phase) * 2.5;
      ctx.save();
      ctx.translate(swimmer.x, swimmer.y + bob);
      ctx.strokeStyle = "rgba(246, 165, 94, 0.34)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 21 + Math.sin(seaTime * 2 + swimmer.phase) * 3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = "#e9884b";
      ctx.beginPath();
      ctx.arc(0, 2, swimmer.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ffe3bd";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 2, 5, -0.2, Math.PI * 1.15);
      ctx.stroke();
      ctx.fillStyle = "#ffd887";
      ctx.beginPath();
      ctx.arc(0, -8, 3, 0, Math.PI * 2);
      ctx.fill();
      const wave = Math.sin(seaTime * 5 + swimmer.phase) * 3;
      ctx.strokeStyle = "#ffb45d";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(5, -4);
      ctx.lineTo(10, -11 + wave);
      ctx.lineTo(12, -17 + wave);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawDebris() {
    for (const obstacle of debris) {
      ctx.save();
      ctx.translate(obstacle.x, obstacle.y);
      ctx.rotate(obstacle.angle);
      ctx.fillStyle = "rgba(1, 13, 17, 0.35)";
      ctx.beginPath();
      ctx.ellipse(2, 5, obstacle.radius + 4, obstacle.radius * 0.7, 0, 0, Math.PI * 2);
      ctx.fill();
      if (obstacle.kind === "log") {
        ctx.fillStyle = "#79563a";
        ctx.fillRect(-20, -7, 40, 14);
        ctx.fillStyle = "#ad8053";
        ctx.fillRect(-17, -6, 32, 4);
        ctx.strokeStyle = "#4e4936";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(-18, 0, 3, 7, 0, 0, Math.PI * 2);
        ctx.ellipse(18, 0, 3, 7, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (obstacle.kind === "crate") {
        ctx.fillStyle = "#805d3c";
        ctx.fillRect(-12, -12, 24, 24);
        ctx.strokeStyle = "#c08c57";
        ctx.lineWidth = 3;
        ctx.strokeRect(-10, -10, 20, 20);
        ctx.beginPath();
        ctx.moveTo(-9, -9);
        ctx.lineTo(9, 9);
        ctx.moveTo(9, -9);
        ctx.lineTo(-9, 9);
        ctx.stroke();
      } else {
        ctx.fillStyle = "#d36d48";
        ctx.beginPath();
        ctx.arc(0, 0, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#f4d8b0";
        ctx.fillRect(-8, -2, 16, 4);
        ctx.fillStyle = "#eadcc0";
        ctx.fillRect(-3, -15, 6, 5);
      }
      ctx.restore();
    }
  }

  function drawImpactParticles() {
    for (const particle of impactParticles) {
      ctx.globalAlpha = Math.max(0, particle.life / particle.maxLife);
      ctx.fillStyle = particle.color;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawFoam() {
    for (const particle of foam) {
      ctx.globalAlpha = Math.max(0, particle.life / particle.maxLife) * 0.7;
      ctx.fillStyle = "#ecfff7";
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawBoat() {
    ctx.save();
    ctx.translate(boat.x, boat.y);
    ctx.rotate(boat.angle);
    if (invulnerability > 0 && Math.floor(seaTime * 28) % 2 === 0) ctx.globalAlpha = 0.42;
    ctx.fillStyle = "rgba(0, 10, 14, 0.4)";
    ctx.beginPath();
    ctx.ellipse(2, 5, 15, 29, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ec743c";
    ctx.beginPath();
    ctx.moveTo(0, -30);
    ctx.bezierCurveTo(8, -23, 12, -10, 12, 10);
    ctx.quadraticCurveTo(11, 25, 0, 27);
    ctx.quadraticCurveTo(-11, 25, -12, 10);
    ctx.bezierCurveTo(-12, -10, -8, -23, 0, -30);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = "#ffb56e";
    ctx.lineWidth = 5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-9, 11);
    ctx.bezierCurveTo(-10, -8, -7, -21, 0, -25);
    ctx.bezierCurveTo(7, -21, 10, -8, 9, 11);
    ctx.stroke();
    ctx.strokeStyle = "#b84d2f";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-9, 15);
    ctx.quadraticCurveTo(0, 21, 9, 15);
    ctx.stroke();

    ctx.fillStyle = "#e9eee1";
    ctx.beginPath();
    ctx.moveTo(-6, 3);
    ctx.lineTo(-5, -12);
    ctx.quadraticCurveTo(0, -17, 5, -12);
    ctx.lineTo(6, 3);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#6eaaa7";
    ctx.fillRect(-4, -11, 8, 6);
    ctx.fillStyle = "#243b3d";
    ctx.fillRect(-5, 3, 10, 4);
    ctx.fillStyle = "#fff0cc";
    ctx.fillRect(-1.5, -21, 3, 3);
    ctx.fillStyle = "#ff5147";
    ctx.fillRect(-10, -17, 3, 3);
    ctx.fillStyle = "#43e5ba";
    ctx.fillRect(7, -17, 3, 3);
    ctx.restore();
  }

  function panel(x, y, width, height, alpha = 0.78) {
    ctx.fillStyle = `rgba(5, 19, 24, ${alpha})`;
    ctx.fillRect(x, y, width, height);
    ctx.strokeStyle = "rgba(197, 230, 215, 0.16)";
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
  }

  function text(value, x, y, size, color = "#e7f2e9", weight = 500, align = "left") {
    ctx.font = `${weight} ${size}px "Bahnschrift", "Trebuchet MS", sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }

  function button(label, x, y, width, target, primary = false) {
    const height = 48;
    clickTargets.push({ x, y, width, height, action: target });
    ctx.fillStyle = primary ? "#e77e42" : "rgba(201, 228, 213, 0.09)";
    ctx.fillRect(x, y, width, height);
    ctx.strokeStyle = primary ? "#ffb26f" : "rgba(211, 235, 221, 0.28)";
    ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
    text(label, x + width / 2, y + height / 2, 14, primary ? "#111d1d" : "#e4f0e5", 700, "center");
  }

  function drawLifeRing(x, y, active) {
    ctx.strokeStyle = active ? "#f19a56" : "rgba(151, 181, 169, 0.36)";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = active ? "#ffe2b7" : "rgba(221, 235, 222, 0.3)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 5, y - 5);
    ctx.lineTo(x - 2, y - 2);
    ctx.moveTo(x + 5, y + 5);
    ctx.lineTo(x + 2, y + 2);
    ctx.stroke();
  }

  function drawWorldIndicators() {
    const visibleSwimmers = swimmers.filter((swimmer) => {
      const onScreen = swimmer.x >= 0 && swimmer.x <= WIDTH && swimmer.y >= 0 && swimmer.y <= HEIGHT;
      return onScreen && Math.hypot(swimmer.x - boat.x, swimmer.y - boat.y) <= CONFIG.indicator.sightRadius;
    });
    if (visibleSwimmers.length === 0 && swimmers.length > 0) {
      const target = swimmers.reduce((nearest, swimmer) => {
        return Math.hypot(swimmer.x - boat.x, swimmer.y - boat.y) < Math.hypot(nearest.x - boat.x, nearest.y - boat.y) ? swimmer : nearest;
      });
      const angle = Math.atan2(target.y - boat.y, target.x - boat.x);
      const margin = CONFIG.indicator.edgeMargin;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const distanceToEdge = Math.min(
        dx > 0 ? (WIDTH - margin - boat.x) / dx : dx < 0 ? (margin - boat.x) / dx : Infinity,
        dy > 0 ? (HEIGHT - margin - boat.y) / dy : dy < 0 ? (margin - boat.y) / dy : Infinity,
      );
      const indicatorDistance = Math.max(0, distanceToEdge);
      const x = boat.x + dx * indicatorDistance;
      const y = boat.y + dy * indicatorDistance;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.fillStyle = "#ffc17c";
      ctx.beginPath();
      ctx.moveTo(12, 0);
      ctx.lineTo(-8, -7);
      ctx.lineTo(-4, 0);
      ctx.lineTo(-8, 7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      text("SWIMMER", x, y - 15, 9, "#ffe2b7", 700, "center");
    }

    if (cargoCount >= MAX_CARGO) {
      const angle = Math.atan2(dock.y - boat.y, dock.x - boat.x);
      ctx.save();
      ctx.translate(boat.x, boat.y - CONFIG.indicator.dockPromptOffset);
      ctx.fillStyle = "rgba(5, 20, 25, 0.9)";
      ctx.fillRect(-84, -13, 168, 26);
      ctx.strokeStyle = "rgba(111, 226, 151, 0.8)";
      ctx.strokeRect(-83.5, -12.5, 167, 25);
      text("RETURN TO DOCK", 0, 0, 11, "#a5e9b5", 700, "center");
      ctx.rotate(angle);
      ctx.fillStyle = "#a5e9b5";
      ctx.beginPath();
      ctx.moveTo(0, 18);
      ctx.lineTo(-6, 27);
      ctx.lineTo(6, 27);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  function drawRain() {
    const tilt = Math.max(-0.55, Math.min(0.55, current.x / (Math.abs(current.y) + 35) * 0.42));
    ctx.beginPath();
    for (const particle of rainParticles) {
      const length = particle.length;
      ctx.moveTo(particle.x, particle.y);
      ctx.lineTo(particle.x + tilt * length, particle.y + length);
    }
    ctx.strokeStyle = `rgba(204, 228, 226, ${Math.min(0.27, 0.12 + stormLevel * 0.025)})`;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  function drawFog() {
    for (const bank of fogBanks) {
      ctx.save();
      ctx.globalAlpha = bank.opacity;
      const gradient = ctx.createRadialGradient(bank.x, bank.y, 3, bank.x, bank.y, bank.width * 0.62);
      gradient.addColorStop(0, "rgba(191, 216, 208, 0.62)");
      gradient.addColorStop(0.58, "rgba(166, 199, 193, 0.28)");
      gradient.addColorStop(1, "rgba(153, 191, 189, 0)");
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.ellipse(bank.x, bank.y, bank.width * 0.62, bank.height * 1.65, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(bank.x - bank.width * 0.28, bank.y + 3, bank.width * 0.36, bank.height, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawLightning() {
    if (lightningFlash <= 0) return;
    ctx.fillStyle = `rgba(236, 249, 246, ${(lightningFlash / CONFIG.storm.flashSeconds) * 0.19})`;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
  }

  function drawControlKey(label, x, y) {
    ctx.fillStyle = "rgba(203, 226, 213, 0.12)";
    ctx.fillRect(x, y, 27, 27);
    ctx.strokeStyle = "rgba(203, 226, 213, 0.38)";
    ctx.strokeRect(x + 0.5, y + 0.5, 26, 26);
    text(label, x + 13.5, y + 13.5, 11, "#d8e8dc", 700, "center");
  }

  function drawHud() {
    panel(14, 14, 252, 104, 0.88);
    text("VESSEL 04  /  HULL", 28, 31, 11, "#a4c6b7", 700);
    for (let segment = 0; segment < 10; segment += 1) {
      const threshold = (segment + 1) * 10;
      const active = hullHealth >= threshold - 10;
      const color = hullHealth > 60 ? "#80c89d" : hullHealth > 30 ? "#efb35f" : "#e76a58";
      ctx.fillStyle = active ? color : "rgba(209, 229, 215, 0.12)";
      ctx.fillRect(75 + segment * 17, 45, 13, 9);
    }
    text("PASSENGERS", 28, 78, 9, "#8fbab3", 700);
    for (let ring = 0; ring < MAX_CARGO; ring += 1) drawLifeRing(120 + ring * 27, 79, ring < cargoCount);
    text(`${cargoCount}/${MAX_CARGO}`, 213, 79, 12, "#edf5e8", 700, "center");

    const compassX = WIDTH / 2;
    const compassY = 68;
    ctx.strokeStyle = "rgba(196, 224, 211, 0.24)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(compassX, compassY, 45, -Math.PI / 2, Math.PI * 1.5);
    ctx.stroke();
    ctx.strokeStyle = "#8edba8";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(compassX, compassY, 45, -Math.PI / 2, -Math.PI / 2 + (1 - shiftRemaining / CONFIG.current.shiftInterval) * Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(5, 20, 25, 0.9)";
    ctx.beginPath();
    ctx.arc(compassX, compassY, 37, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(204, 229, 215, 0.32)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(compassX, compassY, 34, 0, Math.PI * 2);
    ctx.stroke();
    text("N", compassX, compassY - 26, 8, "#9cbeb0", 700, "center");
    const direction = Math.atan2(current.y, current.x);
    ctx.save();
    ctx.translate(compassX, compassY + 1);
    ctx.rotate(direction);
    ctx.fillStyle = "#f29a58";
    ctx.beginPath();
    ctx.moveTo(20, 0);
    ctx.lineTo(-7, -5);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-7, 5);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#d8e8dc";
    ctx.beginPath();
    ctx.arc(0, 0, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    const knots = Math.round(Math.hypot(current.x, current.y) * (1 + stormLevel * CONFIG.storm.currentPerStage) * 0.45);
    text(`${knots} KTS`, compassX, 121, 11, "#e7f2e9", 700, "center");
    if (shiftRemaining <= CONFIG.current.warningSeconds + 0.1) {
      ctx.globalAlpha = 0.72 + Math.sin(seaTime * 10) * 0.28;
      text(`SHIFT IN ${shiftRemaining.toFixed(1)}s`, compassX, 140, 10, "#ffb17c", 700, "center");
      ctx.globalAlpha = 1;
    }

    panel(700, 14, 246, 104, 0.88);
    text("MISSION METRICS", 716, 31, 11, "#a4c6b7", 700);
    text(`SCORE  ${String(score).padStart(5, "0")}`, 716, 53, 12, "#edf5e8", 700);
    text(`RESCUED  ${String(rescued).padStart(2, "0")} / ${MISSION_TARGET}`, 716, 75, 12, "#edf5e8", 600);
    const minutes = Math.floor(missionTime / 60).toString().padStart(2, "0");
    const seconds = Math.floor(missionTime % 60).toString().padStart(2, "0");
    if (missionTime < CONFIG.hud.lowTimeWarningSeconds && Math.floor(seaTime * 5) % 2 === 0) {
      ctx.fillStyle = "rgba(228, 70, 60, 0.14)";
      ctx.fillRect(702, 88, 242, 25);
    }
    text(`${minutes}:${seconds}`, 860, 96, 19, missionTime < 20 ? "#ff665b" : "#edf5e8", 700, "right");
    if (comboFlashTimer > 0 && deliveryMultiplier > 1) {
      ctx.globalAlpha = Math.min(1, comboFlashTimer);
      panel(362, 157, 236, 32, 0.85);
      text(`TRIPLE RESCUE  x${deliveryMultiplier.toFixed(1)}  /  HULL +15`, 480, 173, 11, "#b0e8b8", 700, "center");
      ctx.globalAlpha = 1;
    }

    panel(204, 592, 742, 32, 0.72);
    text("W / UP  THROTTLE", 220, 608, 10, "#d7e8dc", 700);
    text("S / DOWN  REVERSE", 375, 608, 10, "#d7e8dc", 700);
    text("A D / LEFT RIGHT  STEER", 555, 608, 10, "#d7e8dc", 700);
    text("M AUDIO   P / ESC PAUSE", 840, 608, 10, "#d7e8dc", 700, "right");
    ctx.strokeStyle = "rgba(209, 240, 223, 0.7)";
    ctx.beginPath();
    ctx.arc(810, 608, 6, 0, Math.PI * 2);
    ctx.stroke();
  }

  function drawMenu() {
    ctx.fillStyle = "rgba(3, 13, 18, 0.57)";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    panel(205, 115, 550, 405, 0.92);
    ctx.fillStyle = "#f19755";
    ctx.fillRect(205, 115, 5, 405);
    text("COASTAL RESPONSE  /  04", 246, 166, 12, "#91bdb3", 700);
    text("BLUEWATER", 242, 218, 45, "#f0f3e7", 700);
    text("RESCUE", 245, 263, 29, "#f19a56", 700);
    text("Five people are adrift. The tide won't wait.", 246, 306, 15, "#c0d4cb", 500);
    text("Carry up to three swimmers, then return to the green harbor dock.", 246, 332, 13, "#92aaa3", 500);
    text("Deliver five to win. Avoid debris, rocks, and the whirlpool.", 246, 354, 13, "#92aaa3", 500);
    button("LAUNCH RESCUE  [ ENTER ]", 246, 392, 214, "start", true);
    text("ENTER LAUNCH    WASD / ARROWS PILOT    M SOUND", 246, 477, 11, "#78958e", 600);
    text("PILOT", 627, 375, 10, "#8fbab3", 700, "center");
    drawControlKey("W", 614, 388);
    drawControlKey("A", 584, 418);
    drawControlKey("S", 614, 418);
    drawControlKey("D", 644, 418);
    text("THROTTLE   /   STEER", 627, 460, 9, "#78958e", 600, "center");
    text("01  /  OPEN WATER", 713, 477, 10, "#78958e", 600, "right");
  }

  function drawOverlay(title, subtitle, primaryLabel, action) {
    ctx.fillStyle = "rgba(3, 13, 18, 0.64)";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    panel(290, 205, 380, 230, 0.94);
    ctx.fillStyle = "#f19755";
    ctx.fillRect(290, 205, 4, 230);
    text(title, 330, 262, 29, "#eef3e7", 700);
    text(subtitle, 330, 301, 14, "#a9c2b9", 500);
    button(primaryLabel, 330, 337, 194, action, true);
    text("ENTER / P / ESC  RESUME     ·     M  SOUND", 330, 412, 10, "#78958e", 600);
  }

  function drawGameOver() {
    ctx.fillStyle = "rgba(3, 13, 18, 0.68)";
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    panel(275, 175, 410, 290, 0.95);
    ctx.fillStyle = won ? "#89cbaa" : "#f19755";
    ctx.fillRect(275, 175, 4, 290);
    text(won ? "MISSION COMPLETE" : "MISSION LOST", 318, 230, 28, "#eef3e7", 700);
    text(won ? "Five swimmers delivered safely to harbor." : "The water has claimed the operation.", 318, 270, 14, "#a9c2b9", 500);
    text(`SCORE  ${score}    /    RESCUED  ${String(rescued).padStart(2, "0")} / ${MISSION_TARGET}`, 318, 313, 12, "#f2a565", 700);
    text(`BEST  ${bestRecords.score}    /    SAVED  ${bestRecords.rescues}`, 318, 337, 10, "#9bb7ad", 600);
    if (newRecord) {
      ctx.fillStyle = "#92dca8";
      ctx.fillRect(526, 186, 124, 26);
      text("NEW RECORD", 588, 199, 10, "#11241b", 700, "center");
    }
    button("PLAY AGAIN  [ ENTER ]", 318, 365, 224, "start", true);
    text("ESC  RETURN TO BRIEFING", 318, 438, 10, "#78958e", 600);
  }

  function render() {
    clickTargets.length = 0;
    ctx.save();
    if (cameraShakeTime > 0 && cameraShakeDuration > 0) {
      const intensity = cameraShakeStrength * cameraShakeTime / cameraShakeDuration;
      ctx.translate((Math.random() * 2 - 1) * intensity, (Math.random() * 2 - 1) * intensity);
    }
    drawWater();
    drawRiptides();
    drawFlow();
    drawDock();
    drawWhirlpool();
    drawReefs();
    drawDebris();
    drawSwimmers();
    drawFoam();
    drawImpactParticles();
    drawBoat();
    drawRain();
    drawFog();
    drawWorldIndicators();
    ctx.restore();
    drawLightning();
    if (state === STATES.PLAYING) drawHud();
    if (state === STATES.MENU) drawMenu();
    if (state === STATES.PAUSED) drawOverlay("MISSION PAUSED", "Your crew is standing by.", "RESUME MISSION", "resume");
    if (state === STATES.GAMEOVER) drawGameOver();
  }

  function frame(timestamp) {
    const frameDelta = lastFrame ? Math.min((timestamp - lastFrame) / 1000, CONFIG.loop.maxFrameDeltaSeconds) : 0;
    lastFrame = timestamp;
    accumulator += frameDelta;
    while (accumulator >= CONFIG.loop.fixedStepSeconds) {
      update(CONFIG.loop.fixedStepSeconds);
      accumulator -= CONFIG.loop.fixedStepSeconds;
    }
    render();
    requestAnimationFrame(frame);
  }

  function seedFlow() {
    for (let index = 0; index < 115; index += 1) {
      flowMarks.push({ x: Math.random() * WIDTH, y: Math.random() * HEIGHT });
    }
    for (let laneIndex = 0; laneIndex < riptides.length; laneIndex += 1) {
      for (let index = 0; index < 34; index += 1) {
        flowMarks.push(randomLaneMark(laneIndex));
      }
    }
  }

  function seedSwimmers() {
    swimmers.length = 0;
    [
      [190, 190], [735, 170], [780, 450], [340, 495],
      [540, 255], [165, 380], [690, 525], [505, 175],
    ].forEach(([x, y]) => swimmers.push(new Swimmer(x, y)));
  }

  function randomLaneMark(laneIndex) {
    const lane = riptides[laneIndex];
    const along = (Math.random() - 0.5) * lane.width;
    const across = (Math.random() - 0.5) * lane.height;
    return {
      x: lane.x + along * Math.cos(lane.angle) - across * Math.sin(lane.angle),
      y: lane.y + along * Math.sin(lane.angle) + across * Math.cos(lane.angle),
      lane: laneIndex,
    };
  }

  function pointerPosition(event) {
    const bounds = canvas.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) / screenScale, y: (event.clientY - bounds.top) / screenScale };
  }

  canvas.addEventListener("pointerdown", (event) => {
    const point = pointerPosition(event);
    const target = clickTargets.find((item) => point.x >= item.x && point.x <= item.x + item.width && point.y >= item.y && point.y <= item.y + item.height);
    if (target) {
      if (target.action === "start") startGame();
      if (target.action === "resume") startGame();
    }
  });

  window.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(key)) event.preventDefault();
    keys.add(key);
    if ((key === "enter" || key === " ") && (state === STATES.MENU || state === STATES.PAUSED || state === STATES.GAMEOVER)) startGame();
    if (key === "p" && !event.repeat) {
      if (state === STATES.PLAYING) {
        state = STATES.PAUSED;
        liveRegion.textContent = "Mission paused.";
      } else if (state === STATES.PAUSED) startGame();
    }
    if (key === "m" && !event.repeat) setMuted(!muted);
    if (key === "escape" && !event.repeat) {
      if (state === STATES.PLAYING) state = STATES.PAUSED;
      else if (state === STATES.PAUSED) startGame();
      else if (state === STATES.GAMEOVER) state = STATES.MENU;
    }
  });
  window.addEventListener("keyup", (event) => keys.delete(event.key.toLowerCase()));
  window.addEventListener("blur", () => keys.clear());
  window.addEventListener("resize", resizeCanvas);

  resizeCanvas();
  seedSwimmers();
  seedFlow();
  seedStormVisuals();
  requestAnimationFrame(frame);
})();