(function (root) {
  'use strict';

  var PROFILE_KEY = 'ddz_profile_v1';
  var PLAYER_ID_KEY = 'ddz_player_id_v1';
  var ACTIVE_ROOM_KEY = 'ddz_active_room_v1';

  var AVATARS = {
    boy: { id: 'boy', path: 'assets/avatar-farmer-boy.jpg', voice: 'man', label: '阿明' },
    girl: { id: 'girl', path: 'assets/avatar-farmer-girl.jpg', voice: 'woman', label: '阿花' },
    landlord: { id: 'landlord', path: 'assets/avatar-landlord.jpg', voice: 'man', label: '王掌柜' }
  };

  function resolveServerBase() {
    if (typeof window === 'undefined') return 'https://ddz-api.suifenglvniao.eu.org';
    var params = new URLSearchParams(window.location.search || '');
    var override = params.get('api');
    if (override) return override.replace(/\/+$/, '');
    var host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return 'http://127.0.0.1:8787';
    }
    return 'https://ddz-api.suifenglvniao.eu.org';
  }

  function toWsBase(httpBase) {
    if (httpBase.indexOf('ws://') === 0 || httpBase.indexOf('wss://') === 0) return httpBase;
    return httpBase.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  }

  function getOrCreatePlayerId() {
    if (typeof localStorage === 'undefined') {
      return 'p_' + Math.random().toString(36).slice(2, 12);
    }
    try {
      var existing = localStorage.getItem(PLAYER_ID_KEY);
      if (existing && existing.length >= 6) return existing;
      var next = 'p_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      localStorage.setItem(PLAYER_ID_KEY, next);
      return next;
    } catch (e) {
      return 'p_' + Math.random().toString(36).slice(2, 12);
    }
  }

  function loadProfile() {
    var fallback = { name: '牌友' + Math.floor(100 + Math.random() * 900), avatar: 'boy' };
    if (typeof localStorage === 'undefined') return fallback;
    try {
      var raw = localStorage.getItem(PROFILE_KEY);
      if (!raw) {
        localStorage.setItem(PROFILE_KEY, JSON.stringify(fallback));
        return fallback;
      }
      var parsed = JSON.parse(raw);
      return {
        name: sanitizeName(parsed.name, fallback.name),
        avatar: AVATARS[parsed.avatar] ? parsed.avatar : 'boy'
      };
    } catch (e) {
      return fallback;
    }
  }

  function saveProfile(profile) {
    var clean = {
      name: sanitizeName(profile.name, '牌友'),
      avatar: AVATARS[profile.avatar] ? profile.avatar : 'boy'
    };
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(PROFILE_KEY, JSON.stringify(clean));
      } catch (e) {}
    }
    return clean;
  }

  function sanitizeName(raw, fallback) {
    var s = String(raw == null ? '' : raw)
      .replace(/[\r\n\t\0<>]/g, '')
      .trim();
    if (!s) return fallback || '牌友';
    return Array.from(s).slice(0, 10).join('');
  }

  function saveActiveRoom(info) {
    if (typeof localStorage === 'undefined') return;
    try {
      if (!info) localStorage.removeItem(ACTIVE_ROOM_KEY);
      else localStorage.setItem(ACTIVE_ROOM_KEY, JSON.stringify(info));
    } catch (e) {}
  }

  function loadActiveRoom() {
    if (typeof localStorage === 'undefined') return null;
    try {
      var raw = localStorage.getItem(ACTIVE_ROOM_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function createClient() {
    var httpBase = resolveServerBase();
    var wsBase = toWsBase(httpBase);
    var playerId = getOrCreatePlayerId();
    var matchWs = null;
    var roomWs = null;
    var serverOffsetMs = 0;

    function syncClock(serverTime) {
      if (typeof serverTime === 'number') {
        serverOffsetMs = serverTime - Date.now();
      }
    }

    function serverNow() {
      return Date.now() + serverOffsetMs;
    }

    function closeMatch() {
      if (matchWs) {
        try {
          matchWs.onclose = null;
          matchWs.close();
        } catch (e) {}
        matchWs = null;
      }
    }

    function closeRoom() {
      if (roomWs) {
        try {
          roomWs.onclose = null;
          roomWs.close();
        } catch (e) {}
        roomWs = null;
      }
    }

    function createFriendRoom() {
      return fetch(httpBase + '/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      }).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
    }

    function connectMatch(profile, handlers) {
      closeMatch();
      var qs =
        'playerId=' +
        encodeURIComponent(playerId) +
        '&name=' +
        encodeURIComponent(profile.name) +
        '&avatar=' +
        encodeURIComponent(profile.avatar);
      var ws = new WebSocket(wsBase + '/ws/match?' + qs);
      matchWs = ws;

      ws.onopen = function () {
        handlers.onOpen && handlers.onOpen();
      };
      ws.onmessage = function (ev) {
        var msg;
        try {
          msg = JSON.parse(ev.data);
        } catch (e) {
          return;
        }
        if (msg.serverTime) syncClock(msg.serverTime);
        handlers.onMessage && handlers.onMessage(msg);
      };
      ws.onerror = function () {
        handlers.onError && handlers.onError('连接匹配服务器失败');
      };
      ws.onclose = function (ev) {
        if (matchWs === ws) matchWs = null;
        handlers.onClose && handlers.onClose(ev);
      };
      return ws;
    }

    function sendMatch(payload) {
      if (matchWs && matchWs.readyState === 1) {
        matchWs.send(JSON.stringify(payload));
      }
    }

    function connectRoom(roomId, mode, profile, handlers) {
      closeRoom();
      var cleanRoom = String(roomId || '').toUpperCase().trim();
      var qs =
        'playerId=' +
        encodeURIComponent(playerId) +
        '&name=' +
        encodeURIComponent(profile.name) +
        '&avatar=' +
        encodeURIComponent(profile.avatar) +
        '&mode=' +
        encodeURIComponent(mode || 'match');
      var ws = new WebSocket(wsBase + '/ws/room/' + encodeURIComponent(cleanRoom) + '?' + qs);
      roomWs = ws;

      ws.onopen = function () {
        handlers.onOpen && handlers.onOpen();
      };
      ws.onmessage = function (ev) {
        var msg;
        try {
          msg = JSON.parse(ev.data);
        } catch (e) {
          return;
        }
        if (msg.state && msg.state.serverTime) syncClock(msg.state.serverTime);
        else if (msg.serverTime) syncClock(msg.serverTime);
        handlers.onMessage && handlers.onMessage(msg);
      };
      ws.onerror = function () {
        handlers.onError && handlers.onError('房间连接异常');
      };
      ws.onclose = function (ev) {
        if (roomWs === ws) roomWs = null;
        handlers.onClose && handlers.onClose(ev);
      };
      return ws;
    }

    function sendRoom(payload) {
      if (roomWs && roomWs.readyState === 1) {
        roomWs.send(JSON.stringify(payload));
        return true;
      }
      return false;
    }

    return {
      httpBase: httpBase,
      wsBase: wsBase,
      playerId: playerId,
      serverNow: serverNow,
      createFriendRoom: createFriendRoom,
      connectMatch: connectMatch,
      sendMatch: sendMatch,
      closeMatch: closeMatch,
      connectRoom: connectRoom,
      sendRoom: sendRoom,
      closeRoom: closeRoom,
      isRoomOpen: function () {
        return !!(roomWs && roomWs.readyState === 1);
      }
    };
  }

  var Net = {
    AVATARS: AVATARS,
    loadProfile: loadProfile,
    saveProfile: saveProfile,
    sanitizeName: sanitizeName,
    saveActiveRoom: saveActiveRoom,
    loadActiveRoom: loadActiveRoom,
    createClient: createClient
  };

  root.DDZ = root.DDZ || {};
  root.DDZ.Net = Net;
})(typeof window !== 'undefined' ? window : globalThis);
