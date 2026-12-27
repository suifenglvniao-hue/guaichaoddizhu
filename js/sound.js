(function (root) {
  'use strict';

  var ctx = null;
  var muted = false;
  var bgmMuted = false;

  var BGM_VOLUME = 0.3;
  var SFX_VOLUME = 0.85;
  var VOICE_VOLUME = 0.95;

  var PACK_URL = 'assets/audio/audio-pack.bin';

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

  var canUseFetchPack =
    typeof window !== 'undefined' &&
    window.location &&
    window.location.protocol !== 'file:' &&
    typeof fetch === 'function';

  var bgmTracks = {};
  var bufferCache = {}; // url -> AudioBuffer
  var rawWavViews = {}; // url -> Uint8Array slice inside audio-pack.bin
  var packStarted = false;
  var packLoaded = false;
  var packFailed = false;
  var packProgress = 0; // 0..100
  var progressListeners = [];
  var htmlAudioPool = {}; // url -> HTMLAudioElement fallback (for file:// or before pack finishes)

  var currentBgmKey = null;
  var desiredBgmKey = null;
  var fadeTimer = null;
  var audioUnlocked = false;
  var resultSfxPlaying = null;
  var resultBufferSource = null;
  var activeVoiceSource = null;
  var activeVoiceAudio = null;
  var voiceDelayTimer = null;

  try {
    muted = localStorage.getItem('ddz_muted') === '1';
    bgmMuted = localStorage.getItem('ddz_bgm_muted') === '1';
  } catch (e) {
    muted = false;
    bgmMuted = false;
  }

  function emitProgress(pct, status) {
    packProgress = pct;
    for (var i = 0; i < progressListeners.length; i++) {
      try {
        progressListeners[i](pct, status);
      } catch (e) {}
    }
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

  // Pure-JS synchronous PCM WAV decoder (handles 8-bit unsigned & 16-bit signed PCM at ANY sample rate,
  // avoiding Chromium/Safari/WeChat decodeAudioData failures on 11025Hz 8-bit mono WAV files!).
  function decodeWavPcm(u8, ac) {
    if (!u8 || u8.length < 44 || !ac) return null;
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    // Check 'RIFF' and 'WAVE'
    if (
      dv.getUint32(0, false) !== 0x52494646 ||
      dv.getUint32(8, false) !== 0x57415645
    ) {
      return null;
    }

    var pos = 12;
    var audioFormat = 1;
    var numChannels = 1;
    var sampleRate = 22050;
    var bitsPerSample = 16;
    var dataOffset = -1;
    var dataLength = 0;

    while (pos + 8 <= u8.length) {
      var chunkId = dv.getUint32(pos, false);
      var chunkSize = dv.getUint32(pos + 4, true);
      var nextPos = pos + 8 + chunkSize + (chunkSize & 1);
      if (chunkId === 0x666d7420) {
        // 'fmt '
        audioFormat = dv.getUint16(pos + 8, true);
        numChannels = dv.getUint16(pos + 10, true);
        sampleRate = dv.getUint32(pos + 12, true);
        bitsPerSample = dv.getUint16(pos + 22, true);
      } else if (chunkId === 0x64617461) {
        // 'data'
        dataOffset = pos + 8;
        dataLength = Math.min(chunkSize, u8.length - dataOffset);
        break;
      }
      pos = nextPos;
    }

    if (audioFormat !== 1 || dataOffset < 0 || dataLength <= 0 || numChannels < 1) {
      return null;
    }
    var bytesPerSample = bitsPerSample / 8;
    if (bytesPerSample !== 1 && bytesPerSample !== 2) return null;
    var frameBytes = numChannels * bytesPerSample;
    var numFrames = Math.floor(dataLength / frameBytes);
    if (numFrames <= 0) return null;

    var buf = ac.createBuffer(numChannels, numFrames, sampleRate);
    var chData = [];
    for (var ch = 0; ch < numChannels; ch++) {
      chData.push(buf.getChannelData(ch));
    }

    if (bytesPerSample === 1) {
      for (var i = 0; i < numFrames; i++) {
        var row = dataOffset + i * numChannels;
        for (var c1 = 0; c1 < numChannels; c1++) {
          chData[c1][i] = (u8[row + c1] - 128) / 128;
        }
      }
    } else {
      for (var j = 0; j < numFrames; j++) {
        var row2 = dataOffset + j * frameBytes;
        for (var c2 = 0; c2 < numChannels; c2++) {
          chData[c2][j] = dv.getInt16(row2 + c2 * 2, true) / 32768;
        }
      }
    }
    return buf;
  }

  function getOrDecodeBuffer(url, ac) {
    if (bufferCache[url]) return bufferCache[url];
    var u8 = rawWavViews[url];
    if (!u8 || !ac) return null;
    try {
      var decoded = decodeWavPcm(u8, ac);
      if (decoded) {
        bufferCache[url] = decoded;
        return decoded;
      }
    } catch (e) {}
    return null;
  }

  function parsePack(arrayBuf) {
    var dv = new DataView(arrayBuf);
    var headerLen = dv.getUint32(0, true);
    var headerBytes = new Uint8Array(arrayBuf, 4, headerLen);
    var headerStr =
      typeof TextDecoder !== 'undefined'
        ? new TextDecoder('utf-8').decode(headerBytes)
        : String.fromCharCode.apply(null, headerBytes);
    var index = JSON.parse(headerStr);
    var dataStart = 4 + headerLen;
    var keys = Object.keys(index);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var entry = index[k];
      rawWavViews[k] = new Uint8Array(arrayBuf, dataStart + entry[0], entry[1]);
    }
    packLoaded = true;
    emitProgress(100, 'ready');
  }

  function startLoadPack() {
    if (packStarted || !canUseFetchPack) {
      if (!canUseFetchPack) emitProgress(100, 'ready');
      return;
    }
    packStarted = true;
    emitProgress(1, 'loading');

    fetch(PACK_URL)
      .then(function (resp) {
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        var total = Number(resp.headers.get('content-length')) || 0;
        if (!resp.body || !resp.body.getReader) {
          return resp.arrayBuffer();
        }
        var reader = resp.body.getReader();
        var chunks = [];
        var received = 0;
        function pump() {
          return reader.read().then(function (res) {
            if (res.done) {
              var full = new Uint8Array(received);
              var pos = 0;
              for (var i = 0; i < chunks.length; i++) {
                full.set(chunks[i], pos);
                pos += chunks[i].length;
              }
              return full.buffer;
            }
            chunks.push(res.value);
            received += res.value.length;
            if (total > 0) {
              emitProgress(Math.min(99, Math.round((received / total) * 100)), 'loading');
            } else {
              // Estimate ~6.2 MB if Content-Length stripped by proxy compression
              emitProgress(Math.min(95, Math.round((received / 6500000) * 100)), 'loading');
            }
            return pump();
          });
        }
        return pump();
      })
      .then(function (buf) {
        parsePack(buf);
      })
      .catch(function () {
        packFailed = true;
        emitProgress(100, 'fallback');
      });
  }

  function playBuffer(url, volume, isResult, opts) {
    var ac = getAudioContext(false);
    if (!ac) return false;
    var buf = getOrDecodeBuffer(url, ac);
    if (!buf) return false;
    var o = opts || {};
    try {
      var src = ac.createBufferSource();
      var gain = ac.createGain();
      src.buffer = buf;
      if (typeof o.rate === 'number') src.playbackRate.value = o.rate;
      gain.gain.value = typeof volume === 'number' ? volume : 1;
      src.connect(gain);
      gain.connect(ac.destination);
      if (isResult) {
        resultBufferSource = src;
        src.onended = function () {
          if (resultBufferSource === src) resultBufferSource = null;
        };
      }
      if (o.isVoice) {
        activeVoiceSource = src;
        src.onended = function () {
          if (activeVoiceSource === src) activeVoiceSource = null;
        };
      }
      src.start(0);
      return true;
    } catch (e) {
      return false;
    }
  }

  function stopActiveVoice() {
    if (voiceDelayTimer) {
      clearTimeout(voiceDelayTimer);
      voiceDelayTimer = null;
    }
    if (activeVoiceSource) {
      try {
        activeVoiceSource.stop();
      } catch (e) {}
      activeVoiceSource = null;
    }
    if (activeVoiceAudio) {
      try {
        activeVoiceAudio.pause();
        activeVoiceAudio.currentTime = 0;
      } catch (e) {}
      activeVoiceAudio = null;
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
    var steps = 18;
    fadeTimer = setInterval(function () {
      step++;
      var t = step / steps;
      // Smooth ease-in-out curve for natural music transitions
      var ease = t * t * (3 - 2 * t);
      if (oldAudio && oldAudio !== newAudio) {
        oldAudio.volume = Math.max(0, startOldVol * (1 - ease));
      }
      if (currentBgmKey === nextKey && !bgmMuted) {
        newAudio.volume = Math.min(BGM_VOLUME, BGM_VOLUME * ease);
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
    }, 36);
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

  function playSfx(name, vol, fallbackFn, rateJitter) {
    if (muted) return;
    var url = SFX_FILES[name];
    if (!url) return;
    var v = typeof vol === 'number' ? vol : SFX_VOLUME;
    var rate = rateJitter ? 1 + (Math.random() - 0.5) * rateJitter : 1;
    if (playBuffer(url, v, false, { rate: rate })) return;
    playHtmlAudio(url, v, fallbackFn, false);
  }

  var SEAT_VOICES = { 0: 'man', 1: 'woman', 2: 'man' };

  function setSeatVoice(seat, gender) {
    SEAT_VOICES[seat] = gender === 'woman' ? 'woman' : 'man';
  }

  function playVoice(seat, clipName, delayMs) {
    if (muted || !clipName) return;
    stopActiveVoice();
    var gender = SEAT_VOICES[seat] || 'man';
    var url = 'assets/audio/voice/' + gender + '/' + clipName + '.wav';
    function fire() {
      voiceDelayTimer = null;
      if (muted) return;
      if (playBuffer(url, VOICE_VOLUME, false, { isVoice: true })) return;
      playHtmlAudio(url, VOICE_VOLUME, null, false);
      activeVoiceAudio = htmlAudioPool[url] || null;
    }
    if (delayMs && delayMs > 0) {
      voiceDelayTimer = setTimeout(fire, delayMs);
    } else {
      fire();
    }
  }

  function playRandomVoice(seat, list, delayMs) {
    if (!list || list.length === 0) return;
    playVoice(seat, list[Math.floor(Math.random() * list.length)], delayMs);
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
    if (playBuffer(url, 0.92, true)) return;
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
    // Start downloading the single packed audio bundle IMMEDIATELY on page open!
    startLoadPack();
  }

  var Sound = {
    DEAL_DURATION_MS: 3810,
    onLoadProgress: function (fn) {
      if (typeof fn !== 'function') return;
      progressListeners.push(fn);
      fn(packProgress, packLoaded ? 'ready' : packFailed ? 'fallback' : 'loading');
    },
    isPackLoaded: function () {
      return packLoaded;
    },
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
      startLoadPack();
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
      playSfx('select', 0.58, null, 0.12);
    },
    deselect: function () {
      playSfx('select', 0.36, null, 0.1);
    },
    click: function () {
      playSfx('click', 0.48, null, 0.08);
    },
    playCard: function () {
      playSfx('play', 0.62, null, 0.08);
    },
    setSeatVoice: setSeatVoice,
    tick: function () {
      playTone(920, 0.045, 'square', 0.04, 0, 740);
    },
    playComboVoice: function (seat, hand, isFollow) {
      if (!hand) return;
      if (hand.type === 'bomb') {
        playVoice(seat, 'zhadan', 0);
        setTimeout(function () { playSfx('bomb', 0.72); }, 90);
        return;
      }
      if (hand.type === 'rocket') {
        playVoice(seat, 'wangzha', 0);
        setTimeout(function () { playSfx('rocket', 0.72); }, 110);
        return;
      }
      // Subtle slap first, voice follows naturally 60ms later so they don't blur together
      playSfx('play', 0.56, null, 0.1);
      if (isFollow && Math.random() < 0.42) {
        playRandomVoice(seat, ['yapai1', 'yapai2', 'yapai3'], 60);
        if (
          hand.type === 'airplane' ||
          hand.type === 'airplane_single' ||
          hand.type === 'airplane_pair'
        ) {
          setTimeout(function () { playSfx('plane', 0.48); }, 120);
        }
        return;
      }
      switch (hand.type) {
        case 'single':
          playVoice(seat, String(singleVoiceIndex(hand.mainRank)), 60);
          break;
        case 'pair':
          playVoice(seat, 'dui' + rankVoiceIndex(hand.mainRank), 60);
          break;
        case 'triple':
          playVoice(seat, 'sange' + rankVoiceIndex(hand.mainRank), 60);
          break;
        case 'triple_one':
          playVoice(seat, 'sandaiyi', 60);
          break;
        case 'triple_pair':
          playVoice(seat, 'sandaiyidui', 60);
          break;
        case 'straight':
          playVoice(seat, 'shunzi', 60);
          break;
        case 'double_straight':
          playVoice(seat, 'liandui', 60);
          break;
        case 'airplane':
        case 'airplane_single':
        case 'airplane_pair':
          playVoice(seat, 'feiji', 40);
          setTimeout(function () { playSfx('plane', 0.48); }, 120);
          break;
        case 'four_two_single':
          playVoice(seat, 'sidaier', 60);
          break;
        case 'four_two_pair':
          playVoice(seat, 'sidailiangdui', 60);
          break;
      }
    },
    pass: function (seat) {
      playRandomVoice(seat, ['buyao1', 'buyao2', 'buyao3', 'buyao4'], 0);
    },
    bid: function (seat, score, hadExistingBid) {
      if (score <= 0) {
        playVoice(seat, hadExistingBid ? 'buqiang' : 'bujiao', 0);
        return;
      }
      var map = { 1: 'jiaodizhu', 2: 'qiangdizhu1', 3: 'qiangdizhu2' };
      playVoice(seat, map[score] || 'jiaodizhu', 0);
    },
    landlord: function () {
      playSfx('double', 0.62);
    },
    alert: function (seat, remaining) {
      playVoice(seat, remaining <= 1 ? 'baojing1' : 'baojing2', 0);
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
