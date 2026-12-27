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

  var COMMON_VOICES = [
    'jiaodizhu', 'bujiao', 'buqiang', 'qiangdizhu1', 'qiangdizhu2',
    'buyao1', 'buyao2', 'buyao3', 'buyao4',
    'yapai1', 'yapai2', 'yapai3',
    'baojing1', 'baojing2',
    'shunzi', 'liandui', 'feiji', 'zhadan', 'wangzha',
    'sandaiyi', 'sandaiyidui', 'sidaier', 'sidailiangdui'
  ];

  var RANK_VOICES = (function () {
    var list = [];
    for (var i = 1; i <= 15; i++) list.push(String(i));
    for (var j = 1; j <= 13; j++) list.push('dui' + j);
    for (var k = 1; k <= 13; k++) list.push('sange' + k);
    return list;
  })();

  var canUseFetchBuffer =
    typeof window !== 'undefined' &&
    window.location &&
    window.location.protocol !== 'file:' &&
    typeof fetch === 'function';

  var bgmTracks = {};
  var bufferCache = {}; // url -> AudioBuffer
  var rawArrayCache = {}; // url -> ArrayBuffer (fetched before AudioContext unlocked)
  var loadingUrls = {}; // url -> Promise
  var failedUrls = {}; // url -> true
  var htmlAudioPool = {}; // url -> HTMLAudioElement fallback
  var preloadStarted = false;

  var currentBgmKey = null;
  var desiredBgmKey = null;
  var fadeTimer = null;
  var audioUnlocked = false;
  var resultSfxPlaying = null; // HTMLAudioElement
  var resultBufferSource = null; // AudioBufferSourceNode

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

  function getAudioContext(allowWhenMuted) {
    if (!allowWhenMuted && muted) return null;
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

  function decodeRawIfReady(url) {
    if (bufferCache[url] || !rawArrayCache[url] || !ctx) return;
    var arr = rawArrayCache[url];
    delete rawArrayCache[url];
    // Clone slice because decodeAudioData detaches the buffer
    ctx.decodeAudioData(
      arr.slice(0),
      function (decoded) {
        bufferCache[url] = decoded;
      },
      function () {
        failedUrls[url] = true;
      }
    );
  }

  function flushPendingDecodes() {
    if (!ctx) return;
    Object.keys(rawArrayCache).forEach(decodeRawIfReady);
  }

  function loadBuffer(url) {
    if (!canUseFetchBuffer || bufferCache[url] || failedUrls[url]) {
      return Promise.resolve(bufferCache[url] || null);
    }
    if (rawArrayCache[url]) {
      if (ctx) decodeRawIfReady(url);
      return Promise.resolve(bufferCache[url] || null);
    }
    if (loadingUrls[url]) return loadingUrls[url];

    var p = fetch(url)
      .then(function (resp) {
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        return resp.arrayBuffer();
      })
      .then(function (arr) {
        delete loadingUrls[url];
        if (!ctx) {
          rawArrayCache[url] = arr;
          return null;
        }
        return new Promise(function (resolve) {
          ctx.decodeAudioData(
            arr.slice(0),
            function (decoded) {
              bufferCache[url] = decoded;
              resolve(decoded);
            },
            function () {
              failedUrls[url] = true;
              resolve(null);
            }
          );
        });
      })
      .catch(function () {
        delete loadingUrls[url];
        failedUrls[url] = true;
        return null;
      });
    loadingUrls[url] = p;
    return p;
  }

  function startPreloadQueue() {
    if (preloadStarted || !canUseFetchBuffer) return;
    preloadStarted = true;

    // Priority queue: 10 core SFX first, then common calls, then rank calls
    var queue = [
      SFX_FILES.select,
      SFX_FILES.play,
      SFX_FILES.click,
      SFX_FILES.deal,
      SFX_FILES.double,
      SFX_FILES.plane,
      SFX_FILES.bomb,
      SFX_FILES.rocket,
      SFX_FILES.win,
      SFX_FILES.lose
    ];
    ['man', 'woman'].forEach(function (g) {
      COMMON_VOICES.forEach(function (v) {
        queue.push('assets/audio/voice/' + g + '/' + v + '.wav');
      });
    });
    ['man', 'woman'].forEach(function (g) {
      RANK_VOICES.forEach(function (v) {
        queue.push('assets/audio/voice/' + g + '/' + v + '.wav');
      });
    });

    var idx = 0;
    var concurrency = 4;
    function pump() {
      if (idx >= queue.length) return;
      var url = queue[idx++];
      loadBuffer(url).then(pump);
    }
    for (var i = 0; i < concurrency; i++) pump();
  }

  function playBuffer(url, volume, isResult) {
    var ac = getAudioContext(false);
    var buf = bufferCache[url];
    if (!ac || !buf) return false;
    try {
      var src = ac.createBufferSource();
      var gain = ac.createGain();
      src.buffer = buf;
      gain.gain.value = typeof volume === 'number' ? volume : 1;
      src.connect(gain);
      gain.connect(ac.destination);
      if (isResult) {
        resultBufferSource = src;
        src.onended = function () {
          if (resultBufferSource === src) resultBufferSource = null;
        };
      }
      src.start(0);
      return true;
    } catch (e) {
      return false;
    }
  }

  function playHtmlAudio(url, volume, onFail, isResult) {
    if (typeof Audio === 'undefined') {
      if (onFail) onFail();
      return;
    }
    var a = htmlAudioPool[url];
    if (!a) {
      a = createAudio(url, false, volume);
      htmlAudioPool[url] = a;
    }
    try {
      a.pause();
      a.currentTime = 0;
      a.volume = typeof volume === 'number' ? volume : 1;
      if (isResult) {
        resultSfxPlaying = a;
        a.onended = function () {
          if (resultSfxPlaying === a) resultSfxPlaying = null;
        };
      }
      a.onerror = function () {
        if (isResult && resultSfxPlaying === a) resultSfxPlaying = null;
        if (onFail) onFail();
      };
      var p = a.play();
      if (p && p.catch) {
        p.catch(function () {
          if (isResult && resultSfxPlaying === a) resultSfxPlaying = null;
          if (onFail) onFail();
        });
      }
    } catch (e) {
      if (onFail) onFail();
    }
  }

  function stopResultSfx() {
    if (resultBufferSource) {
      try {
        resultBufferSource.stop();
      } catch (e) {}
      resultBufferSource = null;
    }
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

  function playTone(freq, duration, type, volume, startOffset, endFreq) {
    var ac = getAudioContext(false);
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
    if (muted) return;
    var url = SFX_FILES[name];
    if (!url) return;
    var v = typeof vol === 'number' ? vol : SFX_VOLUME;
    if (bufferCache[url] && playBuffer(url, v, false)) return;
    if (rawArrayCache[url] && ctx) decodeRawIfReady(url);
    if (canUseFetchBuffer && !bufferCache[url] && !failedUrls[url]) loadBuffer(url);
    playHtmlAudio(url, v, fallbackFn, false);
  }

  var SEAT_VOICES = { 0: 'man', 1: 'woman', 2: 'man' };

  function setSeatVoice(seat, gender) {
    SEAT_VOICES[seat] = gender === 'woman' ? 'woman' : 'man';
  }

  function playVoice(seat, clipName) {
    if (muted || !clipName) return;
    var gender = SEAT_VOICES[seat] || 'man';
    var url = 'assets/audio/voice/' + gender + '/' + clipName + '.wav';
    if (bufferCache[url] && playBuffer(url, VOICE_VOLUME, false)) return;
    if (rawArrayCache[url] && ctx) decodeRawIfReady(url);
    if (canUseFetchBuffer && !bufferCache[url] && !failedUrls[url]) loadBuffer(url);
    playHtmlAudio(url, VOICE_VOLUME, null, false);
  }

  function playRandomVoice(seat, list) {
    if (!list || list.length === 0) return;
    playVoice(seat, list[Math.floor(Math.random() * list.length)]);
  }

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
    if (muted) return;
    var url = SFX_FILES[name];
    if (!url) {
      fallbackFn();
      return;
    }
    if (bufferCache[url] && playBuffer(url, 0.92, true)) return;
    var fellBack = false;
    function safeFallback() {
      if (fellBack) return;
      fellBack = true;
      fallbackFn();
    }
    playHtmlAudio(url, 0.92, safeFallback, true);
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        stopAllBgmImmediate();
      } else if (desiredBgmKey && !bgmMuted && audioUnlocked && !resultSfxPlaying && !resultBufferSource) {
        fadeToBgm(desiredBgmKey);
      }
    });
    // Start quiet background fetch of SFX/voices right after initial page paint
    if (canUseFetchBuffer) {
      setTimeout(startPreloadQueue, 400);
    }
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
      getAudioContext(true);
      flushPendingDecodes();
      startPreloadQueue();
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
    setSeatVoice: setSeatVoice,
    tick: function () {
      playTone(920, 0.045, 'square', 0.04, 0, 740);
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
