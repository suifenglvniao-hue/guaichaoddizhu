(function (root) {
  'use strict';

  var ctx = null;
  var muted = false;
  var bgmMuted = false;

  var BGM_VOLUME = 0.3;
  var SFX_VOLUME = 0.85;
  var VOICE_VOLUME = 0.95;

  var BGM_FILES = {
    intro: 'assets/audio/bgm-intro.mp3',
    normal: 'assets/audio/bgm-normal.mp3',
    upbeat: 'assets/audio/bgm-upbeat.mp3',
    urgent: 'assets/audio/bgm-urgent.mp3'
  };

  var SFX_FILES = {
    deal: 'assets/audio/sfx/fapai.wav',
    play: 'assets/audio/sfx/chupai.wav',
    select: 'assets/audio/sfx/xuanpai.wav',
    click: 'assets/audio/sfx/xuanze.wav',
    bomb: 'assets/audio/sfx/bomb.wav',
    rocket: 'assets/audio/sfx/longbomb.wav',
    plane: 'assets/audio/sfx/plane.wav',
    double: 'assets/audio/sfx/double.wav',
    win: 'assets/audio/sfx/win.wav',
    lose: 'assets/audio/sfx/lose.wav'
  };

  var bgmTracks = {};
  var sfxCache = {};
  var voiceCache = {};
  var currentBgmKey = null;
  var desiredBgmKey = null;
  var fadeTimer = null;
  var audioUnlocked = false;
  var resultSfxPlaying = null;

  try {
    muted = localStorage.getItem('ddz_muted') === '1';
    bgmMuted = localStorage.getItem('ddz_bgm_muted') === '1';
  } catch (e) {
    muted = false;
    bgmMuted = false;
  }

  function createAudio(src, loop, volume) {
    if (typeof Audio === 'undefined') return null;
    var a = new Audio(src);
    a.preload = 'auto';
    a.loop = !!loop;
    a.volume = typeof volume === 'number' ? volume : 1;
    return a;
  }

  function initBgmElements() {
    if (typeof Audio === 'undefined') return;
    if (!bgmTracks.intro) {
      bgmTracks.intro = createAudio(BGM_FILES.intro, true, 0);
      bgmTracks.normal = createAudio(BGM_FILES.normal, true, 0);
      bgmTracks.upbeat = createAudio(BGM_FILES.upbeat, true, 0);
      bgmTracks.urgent = createAudio(BGM_FILES.urgent, true, 0);
    }
  }

  function stopResultSfx() {
    if (resultSfxPlaying) {
      try {
        resultSfxPlaying.pause();
        resultSfxPlaying.currentTime = 0;
      } catch (e) {}
      resultSfxPlaying = null;
    }
  }

  function clearFade() {
    if (fadeTimer) {
      clearInterval(fadeTimer);
      fadeTimer = null;
    }
  }

  function stopAllBgmImmediate() {
    clearFade();
    Object.keys(bgmTracks).forEach(function (k) {
      var t = bgmTracks[k];
      if (!t) return;
      try {
        t.pause();
        t.volume = 0;
      } catch (e) {}
    });
    currentBgmKey = null;
  }

  function fadeToBgm(nextKey) {
    desiredBgmKey = nextKey;
    initBgmElements();

    if (!nextKey || bgmMuted || !audioUnlocked) {
      if (bgmMuted || !nextKey) stopAllBgmImmediate();
      return;
    }

    if (currentBgmKey === nextKey) {
      var cur = bgmTracks[currentBgmKey];
      if (cur && cur.paused) {
        cur.volume = BGM_VOLUME;
        cur.play().catch(function () {});
      }
      return;
    }

    clearFade();
    var oldKey = currentBgmKey;
    var oldAudio = oldKey ? bgmTracks[oldKey] : null;
    var newAudio = bgmTracks[nextKey];
    if (!newAudio) return;

    currentBgmKey = nextKey;
    try {
      newAudio.currentTime = 0;
    } catch (e) {}
    newAudio.volume = 0;
    var p = newAudio.play();
    if (p && p.catch) {
      p.catch(function () {
        if (currentBgmKey === nextKey) currentBgmKey = null;
      });
    }

    var startOldVol = oldAudio ? oldAudio.volume : 0;
    var step = 0;
    var steps = 12;
    fadeTimer = setInterval(function () {
      step++;
      var t = step / steps;
      if (oldAudio && oldAudio !== newAudio) {
        oldAudio.volume = Math.max(0, startOldVol * (1 - t));
      }
      if (currentBgmKey === nextKey && !bgmMuted) {
        newAudio.volume = Math.min(BGM_VOLUME, BGM_VOLUME * t);
      }
      if (step >= steps) {
        clearFade();
        if (oldAudio && oldAudio !== newAudio) {
          try {
            oldAudio.pause();
            oldAudio.volume = 0;
          } catch (e) {}
        }
      }
    }, 35);
  }

  function ensureContext() {
    if (muted) return null;
    if (typeof window === 'undefined') return null;
    if (!ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(function () {});
    }
    return ctx;
  }

  function playTone(freq, duration, type, volume, startOffset, endFreq) {
    var ac = ensureContext();
    if (!ac) return;
    var now = ac.currentTime + (startOffset || 0);
    var osc = ac.createOscillator();
    var gain = ac.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume || 0.12, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function playWinFallback() {
    var melody = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
    var timing = [0, 0.1, 0.2, 0.32, 0.5, 0.62];
    var dur = [0.12, 0.12, 0.14, 0.2, 0.12, 0.45];
    for (var i = 0; i < melody.length; i++) {
      playTone(melody[i], dur[i], 'triangle', 0.12, timing[i]);
    }
  }

  function playLoseFallback() {
    var melody = [392, 349.23, 329.63, 261.63];
    for (var i = 0; i < melody.length; i++) {
      playTone(melody[i], 0.24, 'triangle', 0.1, i * 0.16);
    }
  }

  function playSfx(name, vol, fallbackFn) {
    if (muted || typeof Audio === 'undefined') return;
    var src = SFX_FILES[name];
    if (!src) return;
    var base = sfxCache[name];
    if (!base) {
      base = createAudio(src, false, vol || SFX_VOLUME);
      sfxCache[name] = base;
    }
    try {
      var inst = base.cloneNode();
      inst.volume = typeof vol === 'number' ? vol : SFX_VOLUME;
      if (fallbackFn) {
        inst.onerror = fallbackFn;
      }
      var p = inst.play();
      if (p && p.catch) {
        p.catch(function () {
          if (fallbackFn) fallbackFn();
        });
      }
    } catch (e) {
      if (fallbackFn) fallbackFn();
    }
  }

  var SEAT_VOICES = { 0: 'man', 1: 'woman', 2: 'man' };

  function setSeatVoice(seat, gender) {
    SEAT_VOICES[seat] = gender === 'woman' ? 'woman' : 'man';
  }

  function playVoice(seat, clipName) {
    if (muted || typeof Audio === 'undefined' || !clipName) return;
    var gender = SEAT_VOICES[seat] || 'man';
    var key = gender + '/' + clipName;
    var src = 'assets/audio/voice/' + gender + '/' + clipName + '.wav';
    var base = voiceCache[key];
    if (!base) {
      base = createAudio(src, false, VOICE_VOLUME);
      voiceCache[key] = base;
    }
    try {
      var inst = base.cloneNode();
      inst.volume = VOICE_VOLUME;
      inst.play().catch(function () {});
    } catch (e) {}
  }

  function playRandomVoice(seat, list) {
    if (!list || list.length === 0) return;
    playVoice(seat, list[Math.floor(Math.random() * list.length)]);
  }

  // Match Midnight-Parlor voice pack numbering:
  // rank 14(A)->1, 15(2)->2, 3..13->3..13, 16(小王)->14, 17(大王)->15
  function singleVoiceIndex(rank) {
    if (rank === 14) return 1;
    if (rank === 15) return 2;
    if (rank === 16) return 14;
    if (rank === 17) return 15;
    return rank;
  }

  function rankVoiceIndex(rank) {
    if (rank === 14) return 1;
    if (rank === 15) return 2;
    return rank;
  }

  function playResultClip(name, fallbackFn) {
    stopResultSfx();
    stopAllBgmImmediate();
    if (muted || typeof Audio === 'undefined') return;
    var src = SFX_FILES[name];
    var clip = src ? createAudio(src, false, 0.92) : null;
    if (!clip) {
      fallbackFn();
      return;
    }
    var fellBack = false;
    function safeFallback() {
      if (fellBack) return;
      fellBack = true;
      resultSfxPlaying = null;
      fallbackFn();
    }
    clip.onended = function () {
      if (resultSfxPlaying === clip) resultSfxPlaying = null;
    };
    clip.onerror = safeFallback;
    resultSfxPlaying = clip;
    try {
      var p = clip.play();
      if (p && p.catch) p.catch(safeFallback);
    } catch (e) {
      safeFallback();
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        stopAllBgmImmediate();
      } else if (desiredBgmKey && !bgmMuted && audioUnlocked && !resultSfxPlaying) {
        fadeToBgm(desiredBgmKey);
      }
    });
  }

  var Sound = {
    isMuted: function () {
      return muted;
    },
    setMuted: function (val) {
      muted = !!val;
      try {
        localStorage.setItem('ddz_muted', muted ? '1' : '0');
      } catch (e) {}
      if (muted) stopResultSfx();
    },
    toggleMute: function () {
      Sound.setMuted(!muted);
      if (!muted) Sound.select();
      return muted;
    },
    isBgmMuted: function () {
      return bgmMuted;
    },
    setBgmMuted: function (val) {
      bgmMuted = !!val;
      try {
        localStorage.setItem('ddz_bgm_muted', bgmMuted ? '1' : '0');
      } catch (e) {}
      if (bgmMuted) {
        stopAllBgmImmediate();
      } else if (desiredBgmKey && audioUnlocked) {
        fadeToBgm(desiredBgmKey);
      }
    },
    toggleBgm: function () {
      Sound.setBgmMuted(!bgmMuted);
      return bgmMuted;
    },
    unlock: function () {
      audioUnlocked = true;
      initBgmElements();
      ensureContext();
      if (desiredBgmKey && !bgmMuted && !currentBgmKey) {
        fadeToBgm(desiredBgmKey);
      }
    },
    playBgm: function (key) {
      stopResultSfx();
      fadeToBgm(key);
    },
    stopBgm: function () {
      desiredBgmKey = null;
      stopAllBgmImmediate();
    },
    getCurrentBgm: function () {
      return currentBgmKey;
    },
    deal: function () {
      playSfx('deal', 0.65);
    },
    select: function () {
      playSfx('select', 0.62);
    },
    deselect: function () {
      playSfx('select', 0.42);
    },
    click: function () {
      playSfx('click', 0.5);
    },
    playCard: function () {
      playSfx('play', 0.62);
    },
    playComboVoice: function (seat, hand, isFollow) {
      if (!hand) return;
      playSfx('play', 0.58);
      if (hand.type === 'bomb') {
        playVoice(seat, 'zhadan');
        playSfx('bomb', 0.85);
        return;
      }
      if (hand.type === 'rocket') {
        playVoice(seat, 'wangzha');
        playSfx('rocket', 0.85);
        return;
      }
      if (isFollow && Math.random() < 0.42) {
        playRandomVoice(seat, ['yapai1', 'yapai2', 'yapai3']);
        if (
          hand.type === 'airplane' ||
          hand.type === 'airplane_single' ||
          hand.type === 'airplane_pair'
        ) {
          playSfx('plane', 0.55);
        }
        return;
      }
      switch (hand.type) {
        case 'single':
          playVoice(seat, String(singleVoiceIndex(hand.mainRank)));
          break;
        case 'pair':
          playVoice(seat, 'dui' + rankVoiceIndex(hand.mainRank));
          break;
        case 'triple':
          playVoice(seat, 'sange' + rankVoiceIndex(hand.mainRank));
          break;
        case 'triple_one':
          playVoice(seat, 'sandaiyi');
          break;
        case 'triple_pair':
          playVoice(seat, 'sandaiyidui');
          break;
        case 'straight':
          playVoice(seat, 'shunzi');
          break;
        case 'double_straight':
          playVoice(seat, 'liandui');
          break;
        case 'airplane':
        case 'airplane_single':
        case 'airplane_pair':
          playVoice(seat, 'feiji');
          playSfx('plane', 0.55);
          break;
        case 'four_two_single':
          playVoice(seat, 'sidaier');
          break;
        case 'four_two_pair':
          playVoice(seat, 'sidailiangdui');
          break;
      }
    },
    pass: function (seat) {
      playRandomVoice(seat, ['buyao1', 'buyao2', 'buyao3', 'buyao4']);
    },
    bid: function (seat, score, hadExistingBid) {
      if (score <= 0) {
        playVoice(seat, hadExistingBid ? 'buqiang' : 'bujiao');
        return;
      }
      var map = { 1: 'jiaodizhu', 2: 'qiangdizhu1', 3: 'qiangdizhu2' };
      playVoice(seat, map[score] || 'jiaodizhu');
    },
    landlord: function () {
      playSfx('double', 0.65);
    },
    setSeatVoice: setSeatVoice,
    tick: function () {
      playTone(920, 0.045, 'square', 0.04, 0, 740);
    },
    alert: function (seat, remaining) {
      playVoice(seat, remaining <= 1 ? 'baojing1' : 'baojing2');
    },
    win: function () {
      playResultClip('win', playWinFallback);
    },
    lose: function () {
      playResultClip('lose', playLoseFallback);
    }
  };

  root.DDZ = root.DDZ || {};
  root.DDZ.Sound = Sound;
})(typeof window !== 'undefined' ? window : globalThis);
