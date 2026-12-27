(function () {
  'use strict';

  var Cards = window.DDZ.Cards;
  var Rules = window.DDZ.Rules;
  var AI = window.DDZ.AI;
  var Sound = window.DDZ.Sound;
  var Game = window.DDZ.Game;
  var Net = window.DDZ.Net;

  var TURN_BASE_SEC = 25;
  var TURN_GRACE_SEC = 5;
  var TURN_TOTAL_MS = (TURN_BASE_SEC + TURN_GRACE_SEC) * 1000;

  var game = Game.createGame();
  var net = Net.createClient();
  var profile = Net.loadProfile();

  var appMode = 'local'; // 'local' | 'online'
  var onlineState = null;
  var onlineRoomId = null;
  var onlineRoomMode = 'match';
  var matchWaitEndsAt = 0;
  var matchTimerId = null;
  var uiClockId = null;
  var localTurnDeadline = null;
  var localDealing = false;
  var dealTimerId = null;
  var gameOverTimerId = null;
  var lastTickSec = -1;
  var lastResultRoundKey = '';
  var lastViewportSig = '';

  var selectedIds = {};
  var hintCache = { list: [], idx: 0, key: '' };
  var aiTimer = null;
  var toastTimer = null;
  var trackerOpen = false;
  var confettiAnim = null;
  var lastBottomKey = '';
  var lastBottomWasRevealed = false;
  var roundNormalBgm = 'normal';
  var bgmRoundIndex = 0;
  var bgmMood = 'intro'; // intro | normal | upbeat | urgent
  var rallyStreak = 0;
  var totalPlaysInRound = 0;
  var urgentBgmActive = false;
  var dragState = { active: false, visited: {}, mode: 'select' };

  var AVATAR_FALLBACK_EMOJI = { 0: '🧑', 1: '👧', 2: '🧔' };

  function el(id) {
    return document.getElementById(id);
  }

  function formatBeans(n) {
    return Number(n || 0).toLocaleString('zh-CN');
  }

  function isFriendMode(vs) {
    return !!(vs && vs.isOnline && vs.mode === 'friend');
  }

  function formatScore(n, isFriend) {
    if (isFriend) {
      var val = Number(n || 0);
      return (val > 0 ? '+' : '') + val + '分';
    }
    return formatBeans(n);
  }

  function avatarInfo(id) {
    return Net.AVATARS[id] || Net.AVATARS.boy;
  }

  function clearAITimer() {
    if (aiTimer) {
      clearTimeout(aiTimer);
      aiTimer = null;
    }
    if (dealTimerId) {
      clearTimeout(dealTimerId);
      dealTimerId = null;
    }
    if (gameOverTimerId) {
      clearTimeout(gameOverTimerId);
      gameOverTimerId = null;
    }
    localDealing = false;
  }

  function showToast(msg, duration) {
    var node = el('toast');
    if (!node) return;
    node.textContent = msg;
    node.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      node.classList.add('hidden');
    }, duration || 1800);
  }

  function setupAvatarFallbacks() {
    [0, 1, 2].forEach(function (seat) {
      var img = el('avatar-' + seat);
      if (!img) return;
      img.addEventListener('error', function () {
        var wrap = img.parentNode;
        if (!wrap || wrap.querySelector('.avatar-fallback')) return;
        img.style.display = 'none';
        var fb = document.createElement('div');
        fb.className = 'avatar-fallback';
        fb.textContent = AVATAR_FALLBACK_EMOJI[seat] || '🙂';
        wrap.insertBefore(fb, wrap.firstChild);
      });
    });
  }

  function applyLocalProfile() {
    var av = avatarInfo(profile.avatar);
    game.state.players[0].name = profile.name;
    game.state.players[0].avatar = av.path;
    Sound.setSeatVoice(0, av.voice);
    Sound.setSeatVoice(1, 'woman');
    Sound.setSeatVoice(2, 'man');
  }

  function syncProfileUI() {
    var inp = el('profile-name-input');
    if (inp) inp.value = profile.name;
    document.querySelectorAll('.avatar-option').forEach(function (btn) {
      var chosen = btn.dataset.avatar === profile.avatar;
      btn.classList.toggle('selected', chosen);
      btn.setAttribute('aria-checked', chosen ? 'true' : 'false');
    });
  }

  function saveProfileFromInputs() {
    var inp = el('profile-name-input');
    if (inp) {
      profile.name = Net.sanitizeName(inp.value, profile.name || '牌友');
      inp.value = profile.name;
    }
    profile = Net.saveProfile(profile);
    applyLocalProfile();
  }

  function screenSeatFromServer(serverSeat, mySeat) {
    return (serverSeat - mySeat + 3) % 3;
  }

  function getViewState() {
    if (appMode === 'online' && onlineState) {
      var mySeat = onlineState.mySeat;
      var players = [{}, {}, {}];
      for (var s = 0; s < 3; s++) {
        var sp = onlineState.players[s];
        var scr = screenSeatFromServer(s, mySeat);
        var av = avatarInfo(sp.avatar);
        Sound.setSeatVoice(scr, av.voice);
        players[scr] = {
          serverSeat: s,
          name: sp.name || av.label,
          avatar: av.path,
          isAI: sp.isAI,
          occupied: sp.occupied,
          isConnected: sp.isConnected,
          role: sp.role,
          beans: sp.beans,
          winsCount: sp.winsCount || 0,
          bid: sp.bid,
          handCount: sp.handCount,
          hand: scr === 0 ? onlineState.myHand || [] : [],
          lastAction: sp.lastAction,
          autoPlay: sp.autoPlay,
          disconnectBudgetMs: sp.disconnectBudgetMs,
          disconnectedAt: sp.disconnectedAt,
          rematchReady: sp.rematchReady
        };
      }
      var curScr = screenSeatFromServer(onlineState.currentSeat, mySeat);
      var lastPlayScr =
        onlineState.lastPlaySeat === -1
          ? -1
          : screenSeatFromServer(onlineState.lastPlaySeat, mySeat);
      var res = onlineState.result
        ? Object.assign({}, onlineState.result, {
            humanWon:
              onlineState.players[mySeat].role === onlineState.result.winnerRole,
            screenDeltas: [
              onlineState.result.deltas[mySeat],
              onlineState.result.deltas[(mySeat + 1) % 3],
              onlineState.result.deltas[(mySeat + 2) % 3]
            ]
          })
        : null;
      return {
        isOnline: true,
        phase: onlineState.phase,
        roomId: onlineState.roomId,
        mode: onlineState.mode,
        hostSeat: onlineState.hostSeat,
        mySeat: mySeat,
        roundNumber: onlineState.roundNumber || 0,
        totalRounds: onlineState.totalRounds || 3,
        seriesComplete: !!onlineState.seriesComplete,
        players: players,
        bottomCards: onlineState.bottomCards || [],
        bottomRevealed: onlineState.bottomRevealed,
        currentSeat: curScr,
        highestBid: onlineState.highestBid,
        lastPlaySeat: lastPlayScr,
        lastPlayHand: onlineState.lastPlayHand,
        baseScore: onlineState.baseScore,
        multiplier: onlineState.multiplier,
        bombCount: onlineState.bombCount,
        playedCounts: onlineState.playedCounts || {},
        turnDeadline: onlineState.turnDeadline,
        result: res,
        stats: game.state.stats
      };
    }

    var st = game.state;
    return {
      isOnline: false,
      phase: st.phase,
      roomId: null,
      mode: 'local',
      hostSeat: 0,
      mySeat: 0,
      players: st.players.map(function (p, idx) {
        return {
          serverSeat: idx,
          name: p.name,
          avatar: p.avatar,
          isAI: idx !== 0,
          occupied: true,
          isConnected: true,
          role: p.role,
          beans: p.beans,
          bid: p.bid,
          handCount: p.hand.length,
          hand: p.hand,
          lastAction: p.lastAction,
          autoPlay: p.autoPlay,
          disconnectBudgetMs: 60000,
          disconnectedAt: null,
          rematchReady: false
        };
      }),
      bottomCards: st.bottomCards,
      bottomRevealed: st.bottomRevealed,
      currentSeat: st.currentSeat,
      highestBid: st.highestBid,
      lastPlaySeat: st.lastPlaySeat,
      lastPlayHand: st.lastPlayHand,
      baseScore: st.baseScore,
      multiplier: st.multiplier,
      bombCount: st.bombCount,
      playedCounts: st.playedCounts,
      turnDeadline: localTurnDeadline,
      result: st.result
        ? Object.assign({}, st.result, { screenDeltas: st.result.deltas })
        : null,
      stats: st.stats
    };
  }

  function isLeadingForView(vs) {
    return vs.lastPlaySeat === -1 || vs.lastPlaySeat === 0;
  }

  function buildCardElement(card, opts) {
    var o = opts || {};
    var div = document.createElement('div');
    div.className = 'card';
    if (o.back) {
      div.classList.add('card-back');
      if (o.mini) div.classList.add('mini');
      return div;
    }
    if (o.mini) div.classList.add('mini');
    if (card.isJoker) {
      div.classList.add(card.rank === 17 ? 'joker-big' : 'joker-small');
    } else if (card.isRed) {
      div.classList.add('red');
    }
    if (o.selected) div.classList.add('selected');
    if (o.flipIn) div.classList.add('flip-in');
    div.dataset.cardId = String(card.id);

    var corner = document.createElement('div');
    corner.className = 'card-corner';
    if (card.isJoker) {
      var jLabel = document.createElement('span');
      jLabel.className = 'card-joker-label';
      jLabel.textContent = card.rank === 17 ? '大王' : '小王';
      corner.appendChild(jLabel);
      var emblem = document.createElement('div');
      emblem.className = 'card-joker-emblem';
      emblem.textContent = card.rank === 17 ? '♛' : '★';
      div.appendChild(emblem);
    } else {
      var rankEl = document.createElement('span');
      rankEl.className = 'card-rank';
      rankEl.textContent = card.label;
      var suitEl = document.createElement('span');
      suitEl.className = 'card-suit';
      suitEl.textContent = Cards.SUIT_SYMBOL[card.suit];
      corner.appendChild(rankEl);
      corner.appendChild(suitEl);
      var centerEl = document.createElement('div');
      centerEl.className = 'card-center';
      centerEl.textContent = Cards.SUIT_SYMBOL[card.suit];
      div.appendChild(centerEl);
    }
    div.appendChild(corner);
    if (o.landlordMark) {
      var tag = document.createElement('div');
      tag.className = 'card-landlord-tag';
      div.appendChild(tag);
    }
    return div;
  }

  function triggerFxBanner(text, variant) {
    var layer = el('fx-layer');
    if (!layer) return;
    var banner = document.createElement('div');
    banner.className = 'fx-banner' + (variant ? ' ' + variant : '');
    banner.textContent = text;
    layer.innerHTML = '';
    layer.appendChild(banner);
    setTimeout(function () {
      if (banner.parentNode === layer) layer.removeChild(banner);
    }, 1250);
  }

  function triggerTableShake() {
    var root = el('app');
    if (!root) return;
    root.classList.remove('shake');
    void root.offsetWidth;
    root.classList.add('shake');
    setTimeout(function () {
      root.classList.remove('shake');
    }, 460);
  }

  function playComboEffect(scrSeat, hand, isFollow) {
    if (!hand) return;
    Sound.playComboVoice(scrSeat, hand, isFollow);
    if (hand.type === 'rocket') {
      triggerTableShake();
      triggerFxBanner('王炸！ ×2', 'rocket');
    } else if (hand.type === 'bomb') {
      triggerTableShake();
      triggerFxBanner('炸弹！ ×2', 'bomb');
    } else if (
      hand.type === 'airplane' ||
      hand.type === 'airplane_single' ||
      hand.type === 'airplane_pair'
    ) {
      triggerFxBanner('飞机！');
    } else if (hand.type === 'straight') {
      triggerFxBanner('顺子！');
    } else if (hand.type === 'double_straight') {
      triggerFxBanner('连对！');
    }
  }

  function syncRotatedLandscape(vw, vh) {
    var root = el('app');
    if (!root) return false;
    var w = vw || document.documentElement.clientWidth || window.innerWidth || 0;
    var h = vh || window.innerHeight || 0;
    // Auto-rotate portrait phones into crisp full-screen landscape Dou Dizhu mode!
    var shouldRotate = w <= 820 && h > w * 1.05;
    var changed = root.classList.contains('rotated-landscape') !== shouldRotate;
    root.classList.toggle('rotated-landscape', shouldRotate);
    return changed;
  }

  function launchConfetti() {
    var canvas = el('confetti-canvas');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    var root = el('app');
    canvas.width = (root && root.clientWidth) || window.innerWidth;
    canvas.height = (root && root.clientHeight) || window.innerHeight;
    var pieces = [];
    var colors = ['#ffd54f', '#ff7043', '#4dd0e1', '#81c784', '#fff59d', '#ff8a65'];
    for (var i = 0; i < 95; i++) {
      pieces.push({
        x: Math.random() * canvas.width,
        y: -20 - Math.random() * canvas.height * 0.4,
        w: 7 + Math.random() * 6,
        h: 5 + Math.random() * 5,
        vy: 2.2 + Math.random() * 3.4,
        vx: (Math.random() - 0.5) * 2.2,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.16,
        color: colors[i % colors.length]
      });
    }
    var frames = 0;
    if (confettiAnim) cancelAnimationFrame(confettiAnim);
    function tick() {
      frames++;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (var i = 0; i < pieces.length; i++) {
        var p = pieces[i];
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vrot;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (frames < 175) {
        confettiAnim = requestAnimationFrame(tick);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
    confettiAnim = requestAnimationFrame(tick);
  }

  function renderHUD(vs) {
    var friend = isFriendMode(vs);
    el('hud-beans').textContent = formatScore(vs.players[0].beans, friend);
    el('hud-record').textContent = vs.stats.wins + '胜 ' + vs.stats.losses + '负';
    el('hud-base').textContent = String(vs.baseScore);
    el('hud-mult').textContent = '×' + vs.multiplier;

    var roundEl = el('hud-round');
    if (roundEl) {
      if (vs.isOnline && vs.roundNumber > 0) {
        roundEl.classList.remove('hidden');
        roundEl.textContent = '第 ' + vs.roundNumber + '/' + (vs.totalRounds || 3) + ' 局';
      } else {
        roundEl.classList.add('hidden');
      }
    }

    var roomPill = el('hud-room');
    if (vs.isOnline && vs.roomId) {
      roomPill.classList.remove('hidden');
      el('hud-room-text').textContent = vs.roomId;
    } else {
      roomPill.classList.add('hidden');
    }

    var restartBtn = el('btn-restart');
    restartBtn.classList.toggle('hidden', vs.isOnline);
    var homeBtn = el('btn-home');
    if (homeBtn) homeBtn.classList.toggle('hidden', vs.isOnline);

    var autoBtn = el('btn-auto');
    autoBtn.classList.toggle('active', !!vs.players[0].autoPlay);
    autoBtn.setAttribute('aria-pressed', vs.players[0].autoPlay ? 'true' : 'false');

    var bgmBtn = el('btn-bgm');
    var bgmOff = Sound.isBgmMuted();
    el('bgm-icon-on').classList.toggle('hidden', bgmOff);
    el('bgm-icon-off').classList.toggle('hidden', !bgmOff);
    bgmBtn.classList.toggle('muted', bgmOff);
    bgmBtn.setAttribute('aria-pressed', bgmOff ? 'true' : 'false');
    bgmBtn.title = bgmOff ? '背景音乐已关闭（点击开启）' : '开关背景音乐';

    var soundBtn = el('btn-sound');
    var muted = Sound.isMuted();
    el('sound-icon-on').classList.toggle('hidden', muted);
    el('sound-icon-off').classList.toggle('hidden', !muted);
    soundBtn.classList.toggle('muted', muted);
    soundBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    soundBtn.title = muted ? '音效已关闭（点击开启）' : '开关音效';

    var bottomKey =
      (vs.bottomRevealed ? 'R:' : 'H:') +
      vs.bottomCards
        .map(function (c) {
          return c ? c.id : 0;
        })
        .join(',');
    if (bottomKey !== lastBottomKey) {
      var shouldFlip = vs.bottomRevealed && !lastBottomWasRevealed;
      lastBottomKey = bottomKey;
      lastBottomWasRevealed = !!vs.bottomRevealed;
      var bc = el('bottom-cards');
      bc.innerHTML = '';
      for (var i = 0; i < 3; i++) {
        var card = vs.bottomCards[i];
        if (!card || !vs.bottomRevealed) {
          bc.appendChild(buildCardElement(null, { back: true, mini: true }));
        } else {
          bc.appendChild(buildCardElement(card, { mini: true, flipIn: shouldFlip }));
        }
      }
    }

    if (trackerOpen) renderTracker(vs);
  }

  function renderTracker(vs) {
    var grid = el('tracker-grid');
    if (!grid) return;
    var viewerCounts = Cards.countByRank(vs.players[0].hand || []);
    grid.innerHTML = '';
    for (var i = 0; i < Cards.ALL_RANKS_DESC.length; i++) {
      var r = Cards.ALL_RANKS_DESC[i];
      var total = r >= 16 ? 1 : 4;
      var cnt = Math.max(0, total - (vs.playedCounts[r] || 0) - (viewerCounts[r] || 0));
      var cell = document.createElement('div');
      cell.className = 'tracker-cell';
      if (cnt === 0) cell.classList.add('empty');
      else if (cnt === 4 && r <= 15) cell.classList.add('hot');

      var rk = document.createElement('div');
      rk.className = 'tracker-rank';
      rk.textContent = r === 17 ? '大' : r === 16 ? '小' : Cards.RANK_LABELS[r];
      var ct = document.createElement('div');
      ct.className = 'tracker-count';
      ct.textContent = String(cnt);
      cell.appendChild(rk);
      cell.appendChild(ct);
      grid.appendChild(cell);
    }
  }

  function renderSeats(vs) {
    var friend = isFriendMode(vs);
    for (var s = 0; s < 3; s++) {
      var p = vs.players[s];
      el('name-' + s).textContent = p.name || '等待中';
      el('beans-' + s).textContent = formatScore(p.beans, friend);
      var avImg = el('avatar-' + s);
      if (avImg && p.avatar && avImg.getAttribute('src') !== p.avatar) {
        avImg.style.display = 'block';
        var oldFb = avImg.parentNode.querySelector('.avatar-fallback');
        if (oldFb) oldFb.remove();
        avImg.src = p.avatar;
      }

      var countWrap = el('count-' + s);
      var num = countWrap.querySelector('.count-num');
      if (num) num.textContent = String(p.handCount);
      countWrap.classList.toggle('danger', vs.phase === 'playing' && p.handCount > 0 && p.handCount <= 2);

      var roleBadge = el('role-' + s);
      if (p.role) {
        roleBadge.className = 'role-badge ' + p.role;
        roleBadge.textContent = p.role === 'landlord' ? '地主' : '农民';
      } else {
        roleBadge.className = 'role-badge hidden';
      }

      var isTurn = (vs.phase === 'bidding' || vs.phase === 'playing') && vs.currentSeat === s;
      var cardBox = el('seat-' + s).querySelector('.player-card');
      var turnRing = el('turn-ring-' + s);
      if (cardBox) cardBox.classList.toggle('active-turn', isTurn);
      if (turnRing) turnRing.classList.toggle('hidden', !isTurn);

      var bubble = el('bubble-' + s);
      var playedEl = el('played-' + s);
      playedEl.innerHTML = '';

      if (!p.lastAction) {
        if (isTurn && s !== 0 && (vs.phase === 'bidding' || vs.phase === 'playing')) {
          bubble.className = 'action-bubble thinking';
          bubble.textContent = p.autoPlay
            ? '托管中…'
            : vs.phase === 'bidding'
              ? '思考叫分…'
              : '思考中…';
        } else {
          bubble.className = 'action-bubble hidden';
        }
      } else if (p.lastAction.type === 'bid') {
        bubble.className = 'action-bubble ' + (p.lastAction.score > 0 ? 'bid' : 'pass');
        bubble.textContent = p.lastAction.text;
      } else if (p.lastAction.type === 'pass') {
        bubble.className = 'action-bubble pass';
        bubble.textContent = '不出';
      } else if (p.lastAction.type === 'play') {
        bubble.className = 'action-bubble hidden';
        var cards = p.lastAction.cards || [];
        for (var ci = 0; ci < cards.length; ci++) {
          playedEl.appendChild(buildCardElement(cards[ci], {}));
        }
      }
    }
  }

  function renderHumanHand(vs, animateDeal) {
    var container = el('hand-container');
    var hand = vs.players[0].hand || [];
    container.innerHTML = '';
    container.classList.remove('two-row');
    if (hand.length === 0) return;

    var sampleCard = document.createElement('div');
    sampleCard.className = 'card';
    sampleCard.style.visibility = 'hidden';
    sampleCard.style.position = 'absolute';
    container.appendChild(sampleCard);
    // Use offsetWidth so CSS rotate(90deg) on portrait phones never swaps width/height!
    var cardW = sampleCard.offsetWidth || 60;
    container.removeChild(sampleCard);

    var n = hand.length;
    var isLandlord = vs.players[0].role === 'landlord';
    var rootEl = el('app');
    var isRotated = !!(rootEl && rootEl.classList.contains('rotated-landscape'));
    var vw = isRotated ? (rootEl.clientWidth || window.innerHeight) : (window.innerWidth || 1280);
    var useTwoRows = !isRotated && vw <= 560 && n > 10;

    function buildRow(cardsSlice, startIdx, zOffset, availW) {
      var row = document.createElement('div');
      row.className = 'hand-row';
      var cnt = cardsSlice.length;
      var idealStep = Math.round(cardW * 0.48);
      var fitStep = cnt > 1 ? Math.floor((availW - cardW) / (cnt - 1)) : idealStep;
      var step = Math.max(12, Math.min(idealStep, fitStep));
      var marginLeft = step - cardW;

      for (var i = 0; i < cnt; i++) {
        var globalIdx = startIdx + i;
        var c = cardsSlice[i];
        var node = buildCardElement(c, {
          selected: !!selectedIds[c.id],
          landlordMark: isLandlord && globalIdx === n - 1
        });
        if (i > 0) node.style.marginLeft = marginLeft + 'px';
        // Sync 17-card dealing animation strictly to fapai.wav (3.813s): 16 * 210ms + 420ms = 3.78s
        if (animateDeal) node.style.animationDelay = globalIdx * 210 + 'ms';
        else node.style.animation = 'none';
        node.style.zIndex = String(zOffset + i + 1);
        row.appendChild(node);
      }
      return row;
    }

    var cs = window.getComputedStyle(container);
    var padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    var containerWidth = Math.max(200, (container.clientWidth || vw) - padX - 8);

    if (useTwoRows) {
      container.classList.add('two-row');
      var topCount = Math.ceil(n / 2);
      container.appendChild(buildRow(hand.slice(0, topCount), 0, 1, containerWidth));
      container.appendChild(buildRow(hand.slice(topCount), topCount, 30, containerWidth));
    } else {
      container.appendChild(buildRow(hand, 0, 1, containerWidth));
    }
  }

  function getSelectedCards(vs) {
    var hand = (vs || getViewState()).players[0].hand || [];
    return hand.filter(function (c) {
      return !!selectedIds[c.id];
    });
  }

  function refreshHandSelectionClasses() {
    var nodes = el('hand-container').querySelectorAll('.card');
    for (var i = 0; i < nodes.length; i++) {
      var cid = Number(nodes[i].dataset.cardId);
      nodes[i].classList.toggle('selected', !!selectedIds[cid]);
    }
    renderControls(getViewState());
  }

  function renderControls(vs) {
    var bidBar = el('bid-controls');
    var playBar = el('play-controls');
    var status = el('turn-status');

    bidBar.classList.add('hidden');
    playBar.classList.add('hidden');
    status.classList.add('hidden');

    if (vs.phase === 'bidding') {
      if (!vs.isOnline && localDealing) {
        status.classList.remove('hidden');
        status.textContent = '发牌中…';
        return;
      }
      if (vs.currentSeat === 0 && !vs.players[0].autoPlay) {
        bidBar.classList.remove('hidden');
        var buttons = bidBar.querySelectorAll('button[data-bid]');
        for (var i = 0; i < buttons.length; i++) {
          var val = Number(buttons[i].dataset.bid);
          buttons[i].disabled = val !== 0 && val <= vs.highestBid;
        }
      } else {
        status.classList.remove('hidden');
        status.textContent = vs.players[0].autoPlay && vs.currentSeat === 0
          ? '托管叫分中…'
          : '等待 ' + vs.players[vs.currentSeat].name + ' 叫分…';
      }
      return;
    }

    if (vs.phase === 'playing') {
      if (vs.players[0].autoPlay && vs.currentSeat === 0) {
        status.classList.remove('hidden');
        status.textContent = '托管出牌中…';
        return;
      }
      if (vs.currentSeat === 0) {
        playBar.classList.remove('hidden');
        var leading = isLeadingForView(vs);
        var target = leading ? null : vs.lastPlayHand;
        var passBtn = el('btn-pass');
        var clearBtn = el('btn-clear');
        var hintBtn = el('btn-hint');
        var playBtn = el('btn-play');

        passBtn.disabled = leading;
        var beatingMoves = leading
          ? [1]
          : Rules.findBeatingMoves(vs.players[0].hand, target, { includeBombs: true });
        var cannotBeat = !leading && beatingMoves.length === 0;
        passBtn.textContent = cannotBeat ? '要不起' : '不出';
        hintBtn.disabled = cannotBeat;

        var chosen = getSelectedCards(vs);
        clearBtn.classList.toggle('hidden', chosen.length === 0);
        var matched = chosen.length > 0 ? Rules.matchPlay(chosen, target) : null;
        playBtn.disabled = !matched;
      } else {
        status.classList.remove('hidden');
        status.textContent = '轮到 ' + vs.players[vs.currentSeat].name + ' 出牌…';
      }
    }
  }

  function renderTimersAndOffline() {
    var vs = getViewState();
    var now = vs.isOnline ? net.serverNow() : Date.now();

    for (var s = 0; s < 3; s++) {
      var timerEl = el('timer-' + s);
      var offEl = el('offline-' + s);
      var p = vs.players[s];

      if (timerEl) {
        var showTimer =
          (vs.phase === 'bidding' || vs.phase === 'playing') &&
          vs.currentSeat === s &&
          !p.autoPlay &&
          typeof vs.turnDeadline === 'number';
        if (showTimer) {
          var remMs = Math.max(0, vs.turnDeadline - now);
          var remSec = Math.ceil(remMs / 1000);
          timerEl.classList.remove('hidden');
          if (remSec > TURN_GRACE_SEC) {
            timerEl.classList.remove('grace');
            timerEl.textContent = String(remSec - TURN_GRACE_SEC);
          } else {
            timerEl.classList.add('grace');
            timerEl.textContent = '+' + Math.max(1, remSec);
            if (s === 0 && remSec !== lastTickSec && remSec >= 1) {
              lastTickSec = remSec;
              Sound.tick();
            }
          }
        } else {
          timerEl.classList.add('hidden');
          timerEl.classList.remove('grace');
          if (s === 0) lastTickSec = -1;
        }
      }

      if (offEl) {
        if (
          vs.isOnline &&
          !p.isAI &&
          !p.isConnected &&
          (vs.phase === 'bidding' || vs.phase === 'playing')
        ) {
          var leftSec = Math.ceil(
            Math.max(0, (p.disconnectBudgetMs || 0) - (p.disconnectedAt ? Math.max(0, now - p.disconnectedAt) : 0)) / 1000
          );
          offEl.classList.remove('hidden');
          offEl.textContent = p.autoPlay ? '已托管代打' : '掉线 剩' + leftSec + 's';
        } else {
          offEl.classList.add('hidden');
        }
      }
    }

    // Re-sync hand layout automatically if viewport rotated or resized without firing resize event
    var vwNow = Math.round(document.documentElement.clientWidth || window.innerWidth || 0);
    var vhNow = Math.round(window.innerHeight || 0);
    syncRotatedLandscape(vwNow, vhNow);
    var vSig = vwNow + 'x' + vhNow;
    if (lastViewportSig && vSig !== lastViewportSig) {
      lastViewportSig = vSig;
      if (vs.phase !== 'idle' && vs.phase !== 'waiting') renderHumanHand(vs, false);
    } else if (!lastViewportSig) {
      lastViewportSig = vSig;
    }

    // Matchmaking countdown
    if (matchWaitEndsAt && !el('match-modal').classList.contains('hidden')) {
      var mLeft = Math.max(0, Math.ceil((matchWaitEndsAt - net.serverNow()) / 1000));
      el('match-timer').textContent = mLeft + 's 后缺人自动补 AI 开局';
    }

    // Local single-player 25+5 timeout enforcement
    if (
      !vs.isOnline &&
      (game.state.phase === 'bidding' || game.state.phase === 'playing') &&
      game.state.currentSeat === 0 &&
      !game.state.players[0].autoPlay &&
      localTurnDeadline &&
      Date.now() >= localTurnDeadline
    ) {
      localTurnDeadline = null;
      showToast('已超时（25+5s），系统自动处理本手');
      if (game.state.phase === 'bidding') {
        handleHumanBid(0);
      } else if (game.isLeading(0)) {
        var move = game.computeAIPlay(0);
        if (move && move.cards && move.cards.length > 0) {
          afterPlayResult(0, game.playCards(0, move.cards), false);
        }
      } else {
        handleHumanPass();
      }
    }
  }

  function startLocalTurnTimer() {
    if (
      (game.state.phase === 'bidding' || game.state.phase === 'playing') &&
      game.state.currentSeat === 0 &&
      !game.state.players[0].autoPlay
    ) {
      localTurnDeadline = Date.now() + TURN_TOTAL_MS;
    } else {
      localTurnDeadline = null;
    }
    renderTimersAndOffline();
  }

  function renderFriendLobby(vs) {
    var modal = el('room-modal');
    if (vs.isOnline && vs.mode === 'friend' && vs.phase === 'waiting') {
      modal.classList.remove('hidden');
      el('start-overlay').classList.add('hidden');
      el('room-code-display').textContent = vs.roomId;
      var list = el('room-seats-list');
      list.innerHTML = '';
      for (var i = 0; i < 3; i++) {
        var p = vs.players[i];
        var row = document.createElement('div');
        row.className = 'room-seat-row' + (p.occupied ? '' : ' empty');
        if (p.occupied) {
          var img = document.createElement('img');
          img.src = p.avatar;
          img.alt = p.name;
          row.appendChild(img);
          var nm = document.createElement('span');
          nm.textContent = p.name + (i === 0 ? '（我）' : '');
          row.appendChild(nm);
          var tag = document.createElement('span');
          tag.className = 'room-seat-tag';
          tag.textContent = p.serverSeat === vs.hostSeat ? '房主' : p.isAI ? 'AI' : '已入座';
          row.appendChild(tag);
        } else {
          row.textContent = '空座位 — 等待好友加入…';
        }
        list.appendChild(row);
      }
      el('btn-room-start').classList.toggle('hidden', vs.mySeat !== vs.hostSeat);
      var isHost = vs.mySeat === vs.hostSeat;
      var curRounds = vs.totalRounds || 3;
      document.querySelectorAll('.round-opt').forEach(function (btn) {
        btn.classList.toggle('hidden', !isHost);
        btn.classList.toggle('selected', Number(btn.dataset.rounds) === curRounds);
      });
      var ro = el('room-rounds-readonly');
      if (ro) {
        ro.classList.toggle('hidden', isHost);
        ro.textContent = '本场共 ' + curRounds + ' 局';
      }
    } else {
      modal.classList.add('hidden');
    }
  }

  function renderAll(animateDeal) {
    var vs = getViewState();
    renderHUD(vs);
    renderSeats(vs);
    renderHumanHand(vs, animateDeal);
    renderControls(vs);
    renderFriendLobby(vs);
    renderTimersAndOffline();
  }

  function showResultModal(vs) {
    var result = vs.result;
    if (!result) return;
    var modal = el('result-modal');
    var banner = el('result-banner');
    var title = el('result-title');
    var tags = el('result-tags');
    var summary = el('result-summary');
    var rows = el('result-rows');
    var reliefBtn = el('btn-relief');
    var nextBtn = el('btn-next-round');

    banner.textContent = result.humanWon ? '大获全胜' : '再接再厉';
    banner.className = 'result-banner ' + (result.humanWon ? 'win' : 'lose');
    title.textContent = result.winnerRole === 'landlord' ? '地主获胜！' : '农民获胜！';

    tags.innerHTML = '';
    if (result.bombCount > 0) {
      var bTag = document.createElement('span');
      bTag.className = 'result-tag special';
      bTag.textContent = '炸弹 ×' + result.bombCount;
      tags.appendChild(bTag);
    }
    if (result.spring) {
      var spTag = document.createElement('span');
      spTag.className = 'result-tag special';
      spTag.textContent = '春天 ×2';
      tags.appendChild(spTag);
    }
    if (result.antiSpring) {
      var aspTag = document.createElement('span');
      aspTag.className = 'result-tag special';
      aspTag.textContent = '反春 ×2';
      tags.appendChild(aspTag);
    }
    var roleTag = document.createElement('span');
    roleTag.className = 'result-tag';
    roleTag.textContent = '你是' + (vs.players[0].role === 'landlord' ? '地主' : '农民');
    tags.appendChild(roleTag);

    var friend = isFriendMode(vs);
    var isSeriesEnd = vs.isOnline && !!result.seriesComplete;
    if (isSeriesEnd) {
      var sortedStandings = vs.players.slice().sort(function (a, b) {
        return b.beans - a.beans;
      });
      var champion = sortedStandings[0];
      var iAmChamp = champion && champion.serverSeat === vs.mySeat;
      banner.textContent = iAmChamp ? '总冠军' : '本轮结束';
      banner.className = 'result-banner ' + (iAmChamp ? 'win' : 'lose');
      title.textContent = '终局总榜（' + (result.totalRounds || 3) + ' 局完毕）';
      summary.textContent = friend
        ? '冠军：' + champion.name + '（总分 ' + (champion.beans > 0 ? '+' : '') + champion.beans + '分）'
        : '冠军：' + champion.name + '（' + formatBeans(champion.beans) + ' 豆）';

      rows.innerHTML = '';
      var medals = ['🥇 ', '🥈 ', '🥉 '];
      for (var si = 0; si < sortedStandings.length; si++) {
        var sp = sortedStandings[si];
        var sRow = document.createElement('div');
        sRow.className = 'result-row' + (sp.serverSeat === vs.mySeat ? ' me' : '');
        var sNm = document.createElement('span');
        sNm.textContent = (medals[si] || '') + sp.name + '（胜' + (sp.winsCount || 0) + '局）';
        var sDl = document.createElement('span');
        sDl.className = 'result-delta ' + (sp.beans >= 0 ? 'pos' : 'neg');
        sDl.textContent = friend
          ? (sp.beans > 0 ? '+' : '') + sp.beans + '分'
          : formatBeans(sp.beans) + '豆';
        var sTag = document.createElement('span');
        sTag.textContent = si === 0 ? '冠军' : si === 1 ? '亚军' : '季军';
        sRow.appendChild(sNm);
        sRow.appendChild(sDl);
        sRow.appendChild(sTag);
        rows.appendChild(sRow);
      }
    } else {
      banner.textContent = result.humanWon ? '大获全胜' : '再接再厉';
      banner.className = 'result-banner ' + (result.humanWon ? 'win' : 'lose');
      title.textContent = vs.isOnline
        ? '第 ' + (result.roundNumber || 1) + '/' + (result.totalRounds || 3) + ' 局 · ' + (result.winnerRole === 'landlord' ? '地主胜' : '农民胜')
        : result.winnerRole === 'landlord' ? '地主获胜！' : '农民获胜！';

      summary.textContent = friend
        ? '底分 ' + result.baseScore + '  ×  倍数 ' + result.multiplier + '（好友房累计积分）'
        : '底分 ' + result.baseScore + '  ×  倍数 ' + result.multiplier + '  ×  基础 ' + Game.UNIT_BEANS + ' 豆';

      rows.innerHTML = '';
      for (var i = 0; i < 3; i++) {
        var p = vs.players[i];
        var d = result.screenDeltas[i];
        var row = document.createElement('div');
        row.className = 'result-row' + (i === 0 ? ' me' : '');
        var nm = document.createElement('span');
        nm.textContent = p.name + '（' + (p.role === 'landlord' ? '地主' : '农民') + '）';
        var dl = document.createElement('span');
        dl.className = 'result-delta ' + (d >= 0 ? 'pos' : 'neg');
        dl.textContent = (d >= 0 ? '+' : '') + formatBeans(d) + (friend ? '分' : '');
        var bal = document.createElement('span');
        bal.textContent = friend
          ? '总分 ' + (p.beans > 0 ? '+' : '') + p.beans + '分'
          : formatBeans(p.beans) + '豆';
        row.appendChild(nm);
        row.appendChild(dl);
        row.appendChild(bal);
        rows.appendChild(row);
      }
    }

    reliefBtn.classList.toggle('hidden', vs.isOnline || vs.players[0].beans >= 1000);
    updateOnlineContinueButton(vs);
    modal.classList.remove('hidden');

    if (result.humanWon) {
      Sound.win();
      launchConfetti();
    } else {
      Sound.lose();
    }
  }

  function updateOnlineContinueButton(vs) {
    var nextBtn = el('btn-next-round');
    if (!nextBtn) return;
    if (!vs.isOnline) {
      nextBtn.disabled = false;
      nextBtn.textContent = '再来一局';
      return;
    }
    var humans = vs.players.filter(function (p) { return !p.isAI && p.isConnected; });
    var readyCount = humans.filter(function (p) { return p.rematchReady; }).length;
    var myReady = vs.players[0].rematchReady;
    var isSeriesEnd = !!(vs.result && vs.result.seriesComplete);
    if (myReady) {
      nextBtn.disabled = true;
      nextBtn.textContent = '已准备 (' + readyCount + '/' + humans.length + ')';
    } else {
      nextBtn.disabled = false;
      nextBtn.textContent = isSeriesEnd ? '再来一轮' : '继续下一局';
    }
  }

  function evaluateDynamicBgm(isBombOrRocket, minRemaining, multiplier) {
    var nextMood = bgmMood;
    if (
      isBombOrRocket ||
      multiplier >= 4 ||
      minRemaining <= 4 ||
      rallyStreak >= 9
    ) {
      nextMood = 'urgent';
    } else if (bgmMood === 'normal' && (rallyStreak >= 5 || totalPlaysInRound >= 10)) {
      nextMood = 'upbeat';
    }
    var rank = { intro: 0, normal: 1, upbeat: 2, urgent: 3 };
    if ((rank[nextMood] || 0) > (rank[bgmMood] || 0)) {
      bgmMood = nextMood;
      urgentBgmActive = nextMood === 'urgent';
      Sound.playBgm(nextMood);
    }
  }

  function handleGameOver(vs) {
    clearAITimer();
    localTurnDeadline = null;
    var delay = 550;
    if (vs.result.spring) {
      triggerFxBanner('春天！ ×2', 'spring');
      delay = 1150;
    } else if (vs.result.antiSpring) {
      triggerFxBanner('反春！ ×2', 'spring');
      delay = 1150;
    }
    gameOverTimerId = setTimeout(function () {
      gameOverTimerId = null;
      showResultModal(vs);
    }, delay);
  }

  // ==================== Local Single-Player Flow ====================
  function startLocalRound(isRedeal) {
    saveProfileFromInputs();
    appMode = 'local';
    onlineState = null;
    net.closeMatch();
    net.closeRoom();
    clearAITimer();
    selectedIds = {};
    hintCache = { list: [], idx: 0, key: '' };
    urgentBgmActive = false;
    rallyStreak = 0;
    totalPlaysInRound = 0;
    bgmMood = 'intro';
    roundNormalBgm = bgmRoundIndex % 2 === 0 ? 'normal' : 'upbeat';
    if (!isRedeal) bgmRoundIndex++;
    el('start-overlay').classList.add('hidden');
    el('result-modal').classList.add('hidden');
    el('match-modal').classList.add('hidden');
    el('room-modal').classList.add('hidden');
    Sound.unlock();
    Sound.playBgm('intro');
    Sound.deal();
    game.startNewRound(isRedeal);
    localDealing = true;
    localTurnDeadline = null;
    renderAll(true);
    if (isRedeal) showToast('无人叫分，重新发牌！', 1800);
    else showToast('发牌中…', 1500);
    dealTimerId = setTimeout(function () {
      dealTimerId = null;
      localDealing = false;
      if (appMode !== 'local' || game.state.phase !== 'bidding') return;
      showToast(game.state.players[game.state.currentSeat].name + ' 先叫分', 1500);
      renderControls(getViewState());
      startLocalTurnTimer();
      scheduleNextTurn();
    }, Sound.DEAL_DURATION_MS || 3810);
  }

  function clearTrickBubblesForNewTrick(keepSeat) {
    for (var s = 0; s < 3; s++) {
      if (s !== keepSeat) game.state.players[s].lastAction = null;
    }
  }

  function afterBidResult(seat, res, hadExistingBid) {
    if (!res.ok) return;
    Sound.bid(seat, res.score, hadExistingBid);
    if (res.event === 'redeal') {
      localTurnDeadline = null;
      renderAll(false);
      aiTimer = setTimeout(function () {
        startLocalRound(true);
      }, 950);
      return;
    }
    if (res.event === 'landlord_assigned') {
      Sound.landlord();
      bgmMood = roundNormalBgm;
      rallyStreak = 0;
      totalPlaysInRound = 0;
      Sound.playBgm(roundNormalBgm);
      var llSeat = res.data.landlordSeat;
      showToast(game.state.players[llSeat].name + ' 成为地主（' + res.data.baseScore + '分）', 1800);
      selectedIds = {};
      hintCache = { list: [], idx: 0, key: '' };
      localTurnDeadline = null;
      renderAll(false);
      aiTimer = setTimeout(function () {
        startLocalTurnTimer();
        scheduleNextTurn();
      }, 1650);
      return;
    }
    renderAll(false);
    startLocalTurnTimer();
    scheduleNextTurn();
  }

  function afterPlayResult(seat, res, wasFollow) {
    if (!res.ok) {
      showToast(res.reason === 'cannot_beat' ? '选中的牌压不住上家' : '不是合法牌型');
      return;
    }
    playComboEffect(seat, res.hand, wasFollow);
    rallyStreak += 1;
    totalPlaysInRound += 1;
    if (res.event !== 'gameover') {
      var minRemLocal = Math.min(
        game.state.players[0].hand.length,
        game.state.players[1].hand.length,
        game.state.players[2].hand.length
      );
      evaluateDynamicBgm(
        res.hand.type === 'bomb' || res.hand.type === 'rocket',
        minRemLocal,
        game.state.multiplier
      );
    }
    if (res.remaining === 1 || res.remaining === 2) {
      setTimeout(function () {
        Sound.alert(seat, res.remaining);
        showToast(game.state.players[seat].name + ' 只剩 ' + res.remaining + ' 张牌！', 1400);
      }, 520);
    }
    if (seat === 0) {
      selectedIds = {};
      hintCache = { list: [], idx: 0, key: '' };
    }
    if (res.event === 'gameover') {
      renderAll(false);
      handleGameOver(getViewState());
      return;
    }
    game.state.players[game.state.currentSeat].lastAction = null;
    renderAll(false);
    startLocalTurnTimer();
    scheduleNextTurn();
  }

  function afterPassResult(seat, res) {
    if (!res.ok) return;
    Sound.pass(seat);
    if (res.event === 'new_trick') {
      rallyStreak = 0;
      clearTrickBubblesForNewTrick(game.state.currentSeat);
    }
    game.state.players[game.state.currentSeat].lastAction = null;
    renderAll(false);
    startLocalTurnTimer();
    scheduleNextTurn();
  }

  function scheduleNextTurn() {
    clearAITimer();
    var st = game.state;
    if (appMode !== 'local') return;
    if (st.phase !== 'bidding' && st.phase !== 'playing') return;
    var seat = st.currentSeat;
    var isBot = seat !== 0 || st.players[0].autoPlay;
    if (!isBot) {
      renderControls(getViewState());
      return;
    }
    // Human-paced natural thinking delay so bidding & playing never feel rushed
    var delay = st.phase === 'bidding'
      ? 1500 + Math.floor(Math.random() * 450)
      : 1250 + Math.floor(Math.random() * 450);
    aiTimer = setTimeout(function () {
      if (st.phase === 'bidding') {
        var hadBid = st.highestBid > 0;
        var bid = game.computeAIBid(seat);
        afterBidResult(seat, game.submitBid(seat, bid), hadBid);
      } else if (st.phase === 'playing') {
        var wasFollow = !game.isLeading(seat);
        var move = game.computeAIPlay(seat);
        if (move && move.cards && move.cards.length > 0) {
          afterPlayResult(seat, game.playCards(seat, move.cards), wasFollow);
        } else {
          afterPassResult(seat, game.passTurn(seat));
        }
      }
    }, delay);
  }

  // ==================== Online Matchmaking & Room Flow ====================
  function startOnlineMatch() {
    saveProfileFromInputs();
    Sound.unlock();
    el('start-overlay').classList.add('hidden');
    el('match-modal').classList.remove('hidden');
    el('match-count').textContent = '连接中…';
    el('match-timer').textContent = '正在连接匹配服务器';
    matchWaitEndsAt = 0;

    net.connectMatch(profile, {
      onMessage: function (msg) {
        if (msg.type === 'queue_status') {
          el('match-count').textContent = msg.count + ' / ' + msg.need;
          matchWaitEndsAt = msg.waitEndsAt;
          renderTimersAndOffline();
        } else if (msg.type === 'matched') {
          el('match-modal').classList.add('hidden');
          matchWaitEndsAt = 0;
          joinOnlineRoom(msg.roomId, 'match');
        }
      },
      onError: function () {
        el('match-modal').classList.add('hidden');
        el('start-overlay').classList.remove('hidden');
        showToast('无法连接匹配服务器，请检查部署地址或先玩单机模式', 2600);
      },
      onClose: function (ev) {
        if (ev && ev.reason !== 'matched' && !el('match-modal').classList.contains('hidden')) {
          el('match-modal').classList.add('hidden');
          el('start-overlay').classList.remove('hidden');
        }
      }
    });
  }

  function createFriendRoom() {
    saveProfileFromInputs();
    Sound.unlock();
    showToast('正在创建房间…', 1200);
    net.createFriendRoom()
      .then(function (data) {
        if (data && data.roomId) {
          joinOnlineRoom(data.roomId, 'friend');
        }
      })
      .catch(function () {
        showToast('创建房间失败，请检查联机后端是否已部署', 2600);
      });
  }

  function joinOnlineRoom(roomId, mode) {
    saveProfileFromInputs();
    clearAITimer();
    localTurnDeadline = null;
    appMode = 'online';
    onlineRoomId = String(roomId).toUpperCase().trim();
    onlineRoomMode = mode || 'match';
    onlineState = null;
    selectedIds = {};
    hintCache = { list: [], idx: 0, key: '' };
    urgentBgmActive = false;
    lastResultRoundKey = '';

    Net.saveActiveRoom({ roomId: onlineRoomId, mode: onlineRoomMode });
    el('start-overlay').classList.add('hidden');
    el('join-modal').classList.add('hidden');
    el('result-modal').classList.add('hidden');

    net.connectRoom(onlineRoomId, onlineRoomMode, profile, {
      onMessage: function (msg) {
        if (msg.type === 'state') {
          var prevPhase = onlineState ? onlineState.phase : null;
          var prevRound = onlineState ? onlineState.roundNumber : -1;
          onlineState = msg.state;
          var animateDeal =
            (prevPhase !== 'bidding' && onlineState.phase === 'bidding') ||
            (onlineState.roundNumber !== prevRound && onlineState.phase === 'bidding');
          if (animateDeal) {
            selectedIds = {};
            hintCache = { list: [], idx: 0, key: '' };
            urgentBgmActive = false;
            rallyStreak = 0;
            totalPlaysInRound = 0;
            bgmMood = 'intro';
            roundNormalBgm = bgmRoundIndex % 2 === 0 ? 'normal' : 'upbeat';
            bgmRoundIndex++;
            el('result-modal').classList.add('hidden');
            Sound.playBgm('intro');
            Sound.deal();
          }
          renderAll(animateDeal);
          if (onlineState.phase === 'gameover') {
            var rKey = onlineState.roomId + '#' + onlineState.roundNumber;
            if (lastResultRoundKey !== rKey) {
              lastResultRoundKey = rKey;
              handleGameOver(getViewState());
            } else {
              updateOnlineContinueButton(getViewState());
            }
          }
        } else if (msg.type === 'event') {
          handleOnlineEvent(msg);
        } else if (msg.type === 'error') {
          showToast(msg.reason === 'cannot_beat' ? '选中的牌压不住上家' : '不是合法牌型');
        }
      },
      onError: function () {
        showToast('房间连接失败，可能已结束或服务器未就绪', 2600);
        exitOnlineToLobby(false);
      },
      onClose: function (ev) {
        if (ev && ev.code === 1000 && ev.reason === 'left') return;
        if (appMode === 'online') {
          showToast('连接已断开，可在首页重连（本局掉线共60秒）', 2800);
        }
      }
    });
  }

  function handleOnlineEvent(msg) {
    if (!onlineState) return;
    var mySeat = onlineState.mySeat;
    var scr = typeof msg.seat === 'number' ? screenSeatFromServer(msg.seat, mySeat) : -1;
    if (msg.event === 'bid') {
      Sound.bid(scr, msg.score, msg.hadExistingBid);
    } else if (msg.event === 'landlord') {
      Sound.landlord();
      bgmMood = roundNormalBgm;
      rallyStreak = 0;
      totalPlaysInRound = 0;
      Sound.playBgm(roundNormalBgm);
      var llName = onlineState.players[msg.landlordSeat].name;
      showToast(llName + ' 成为地主（' + msg.baseScore + '分）', 1800);
    } else if (msg.event === 'play') {
      playComboEffect(scr, msg.hand, msg.wasFollow);
      rallyStreak += 1;
      totalPlaysInRound += 1;
      if (msg.remaining > 0) {
        var minRemOnline = Math.min(
          onlineState.players[0].handCount,
          onlineState.players[1].handCount,
          onlineState.players[2].handCount
        );
        evaluateDynamicBgm(
          msg.hand.type === 'bomb' || msg.hand.type === 'rocket',
          Math.min(minRemOnline, msg.remaining),
          onlineState.multiplier
        );
      }
      if (msg.remaining === 1 || msg.remaining === 2) {
        setTimeout(function () {
          Sound.alert(scr, msg.remaining);
          showToast(onlineState.players[msg.seat].name + ' 只剩 ' + msg.remaining + ' 张牌！', 1400);
        }, 520);
      }
      if (scr === 0) {
        selectedIds = {};
        hintCache = { list: [], idx: 0, key: '' };
      }
    } else if (msg.event === 'pass') {
      if (msg.newTrick) rallyStreak = 0;
      Sound.pass(scr);
    } else if (msg.event === 'redeal') {
      showToast('无人叫分，重新发牌！');
    } else if (msg.event === 'offline') {
      showToast(msg.name + ' 掉线了，保留席位重连中…', 2200);
    } else if (msg.event === 'online') {
      showToast(msg.name + ' 已重连回到牌桌', 1600);
    } else if (msg.event === 'timeout') {
      showToast(msg.name + (msg.autoPlay ? ' 连续超时，已切换托管' : ' 超时自动操作'), 1800);
    } else if (msg.event === 'toast') {
      showToast(msg.text, 2200);
    }
  }

  function returnToHome() {
    if (appMode === 'online') {
      exitOnlineToLobby(true);
      return;
    }
    clearAITimer();
    localTurnDeadline = null;
    selectedIds = {};
    hintCache = { list: [], idx: 0, key: '' };
    urgentBgmActive = false;
    Sound.stopBgm();
    if (game.state.phase !== 'idle') {
      game.state.phase = 'idle';
      game.state.players[0].autoPlay = false;
    }
    el('result-modal').classList.add('hidden');
    el('match-modal').classList.add('hidden');
    el('room-modal').classList.add('hidden');
    el('start-overlay').classList.remove('hidden');
    syncProfileUI();
    refreshReconnectBanner();
    renderAll(false);
  }

  function exitOnlineToLobby(sendLeave) {
    if (sendLeave && net.isRoomOpen()) {
      net.sendRoom({ type: 'leave' });
    }
    net.closeMatch();
    net.closeRoom();
    Net.saveActiveRoom(null);
    appMode = 'local';
    onlineState = null;
    onlineRoomId = null;
    selectedIds = {};
    Sound.stopBgm();
    el('room-modal').classList.add('hidden');
    el('match-modal').classList.add('hidden');
    el('result-modal').classList.add('hidden');
    el('start-overlay').classList.remove('hidden');
    syncProfileUI();
    refreshReconnectBanner();
    renderAll(false);
  }

  function refreshReconnectBanner() {
    var saved = Net.loadActiveRoom();
    var banner = el('reconnect-banner');
    if (saved && saved.roomId) {
      banner.classList.remove('hidden');
      el('reconnect-text').textContent = '发现联机对局：' + saved.roomId;
    } else {
      banner.classList.add('hidden');
    }
  }

  // ==================== Unified Player Actions ====================
  function handleHumanBid(score) {
    Sound.unlock();
    if (appMode === 'online') {
      if (!onlineState || onlineState.phase !== 'bidding') return;
      net.sendRoom({ type: 'bid', score: score });
      return;
    }
    if (game.state.phase !== 'bidding' || game.state.currentSeat !== 0) return;
    var hadBid = game.state.highestBid > 0;
    afterBidResult(0, game.submitBid(0, score), hadBid);
  }

  function handleHumanPlay() {
    Sound.unlock();
    var vs = getViewState();
    var chosen = getSelectedCards(vs);
    if (chosen.length === 0) return;
    if (appMode === 'online') {
      if (!onlineState || onlineState.phase !== 'playing') return;
      net.sendRoom({
        type: 'play',
        cardIds: chosen.map(function (c) {
          return c.id;
        })
      });
      return;
    }
    if (game.state.phase !== 'playing' || game.state.currentSeat !== 0) return;
    var wasFollow = !game.isLeading(0);
    afterPlayResult(0, game.playCards(0, chosen), wasFollow);
  }

  function handleHumanPass() {
    Sound.unlock();
    var vs = getViewState();
    if (vs.phase !== 'playing' || vs.currentSeat !== 0 || isLeadingForView(vs)) return;
    selectedIds = {};
    if (appMode === 'online') {
      net.sendRoom({ type: 'pass' });
      return;
    }
    afterPassResult(0, game.passTurn(0));
  }

  function handleHumanHint() {
    Sound.unlock();
    var vs = getViewState();
    if (vs.phase !== 'playing' || vs.currentSeat !== 0) return;
    var leading = isLeadingForView(vs);
    var target = leading ? null : vs.lastPlayHand;
    var cacheKey =
      vs.players[0].hand.length +
      ':' +
      (target ? target.type + '_' + target.mainRank + '_' + target.length : 'lead');
    if (hintCache.key !== cacheKey) {
      hintCache = {
        key: cacheKey,
        list: AI.getHints(vs.players[0].hand, target),
        idx: 0
      };
    }
    if (hintCache.list.length === 0) {
      showToast('没有大过上家的牌，请点“要不起”');
      return;
    }
    var pick = hintCache.list[hintCache.idx % hintCache.list.length];
    hintCache.idx += 1;
    selectedIds = {};
    for (var i = 0; i < pick.cards.length; i++) {
      selectedIds[pick.cards[i].id] = true;
    }
    Sound.select();
    refreshHandSelectionClasses();
  }

  function handleClearSelection() {
    if (Object.keys(selectedIds).length === 0) return;
    selectedIds = {};
    Sound.deselect();
    refreshHandSelectionClasses();
  }

  // ==================== Pointer Drag-Sweep Selection ====================
  function bindHandPointerEvents() {
    var container = el('hand-container');
    function getCardNodeFromPoint(x, y) {
      var target = document.elementFromPoint(x, y);
      if (!target) return null;
      var cardNode = target.closest('.card');
      return cardNode && container.contains(cardNode) ? cardNode : null;
    }
    container.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      Sound.unlock();
      var node = e.target.closest('.card');
      if (!node || !container.contains(node)) return;
      var cid = Number(node.dataset.cardId);
      dragState.active = true;
      dragState.visited = {};
      dragState.mode = selectedIds[cid] ? 'deselect' : 'select';
      dragState.visited[cid] = true;
      node.classList.add('drag-hover');
      container.setPointerCapture && container.setPointerCapture(e.pointerId);
    });
    container.addEventListener('pointermove', function (e) {
      if (!dragState.active) return;
      var node = getCardNodeFromPoint(e.clientX, e.clientY);
      if (!node) return;
      var cid = Number(node.dataset.cardId);
      if (!dragState.visited[cid]) {
        dragState.visited[cid] = true;
        node.classList.add('drag-hover');
      }
    });
    function finishDrag() {
      if (!dragState.active) return;
      dragState.active = false;
      var ids = Object.keys(dragState.visited);
      container.querySelectorAll('.drag-hover').forEach(function (n) {
        n.classList.remove('drag-hover');
      });
      if (ids.length === 0) return;
      for (var j = 0; j < ids.length; j++) {
        var cid = Number(ids[j]);
        if (dragState.mode === 'select') selectedIds[cid] = true;
        else delete selectedIds[cid];
      }
      if (dragState.mode === 'select') Sound.select();
      else Sound.deselect();
      refreshHandSelectionClasses();
    }
    container.addEventListener('pointerup', finishDrag);
    container.addEventListener('pointercancel', finishDrag);
    window.addEventListener('pointerup', finishDrag);
  }

  function bindEvents() {
    el('profile-name-input').addEventListener('input', function () {
      var raw = el('profile-name-input').value.trim();
      if (raw) {
        profile.name = Net.sanitizeName(raw, profile.name);
        Net.saveProfile(profile);
        applyLocalProfile();
      }
    });
    el('profile-name-input').addEventListener('blur', saveProfileFromInputs);
    el('profile-name-input').addEventListener('change', saveProfileFromInputs);
    el('profile-name-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveProfileFromInputs();
        el('profile-name-input').blur();
      }
    });
    document.querySelectorAll('.avatar-option').forEach(function (btn) {
      btn.addEventListener('click', function () {
        profile.avatar = btn.dataset.avatar;
        saveProfileFromInputs();
        syncProfileUI();
        Sound.unlock();
        Sound.select();
      });
    });

    el('btn-match').addEventListener('click', startOnlineMatch);
    el('btn-match-now').addEventListener('click', function () {
      net.sendMatch({ type: 'start_now' });
    });
    el('btn-match-cancel').addEventListener('click', function () {
      net.sendMatch({ type: 'cancel' });
      net.closeMatch();
      matchWaitEndsAt = 0;
      el('match-modal').classList.add('hidden');
      el('start-overlay').classList.remove('hidden');
    });

    el('btn-create-room').addEventListener('click', createFriendRoom);
    el('btn-join-room-open').addEventListener('click', function () {
      el('join-modal').classList.remove('hidden');
      el('join-room-input').focus();
    });
    el('btn-join-confirm').addEventListener('click', function () {
      var code = el('join-room-input').value.trim().toUpperCase();
      if (code.length < 4) {
        showToast('请输入正确的房号');
        return;
      }
      joinOnlineRoom(code, 'friend');
    });
    el('btn-copy-room').addEventListener('click', function () {
      if (!onlineRoomId) return;
      var url = window.location.origin + window.location.pathname + '?room=' + onlineRoomId;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(function () {
          showToast('已复制邀请链接：' + onlineRoomId);
        }).catch(function () {
          showToast('房号：' + onlineRoomId);
        });
      } else {
        showToast('房号：' + onlineRoomId);
      }
    });
    el('btn-room-start').addEventListener('click', function () {
      net.sendRoom({ type: 'start_game' });
    });
    document.querySelectorAll('.round-opt').forEach(function (btn) {
      btn.addEventListener('click', function () {
        net.sendRoom({ type: 'set_rounds', totalRounds: Number(btn.dataset.rounds) });
      });
    });
    el('btn-room-leave').addEventListener('click', function () {
      exitOnlineToLobby(true);
    });
    el('btn-leave-room').addEventListener('click', function () {
      exitOnlineToLobby(true);
    });
    el('btn-reconnect').addEventListener('click', function () {
      var saved = Net.loadActiveRoom();
      if (saved && saved.roomId) joinOnlineRoom(saved.roomId, saved.mode);
    });

    el('btn-start').addEventListener('click', function () {
      startLocalRound(false);
    });
    el('btn-next-round').addEventListener('click', function () {
      if (appMode === 'online') {
        net.sendRoom({ type: 'rematch' });
        el('btn-next-round').disabled = true;
        el('btn-next-round').textContent = '已准备，等待其他玩家…';
        return;
      }
      startLocalRound(false);
    });
    el('btn-home').addEventListener('click', returnToHome);
    el('btn-result-home').addEventListener('click', returnToHome);
    el('btn-restart').addEventListener('click', function () {
      startLocalRound(false);
    });
    el('btn-relief').addEventListener('click', function () {
      var bonus = game.claimRelief();
      showToast('已领取低保 +' + formatBeans(bonus) + ' 欢乐豆！');
      el('btn-relief').classList.add('hidden');
      renderHUD(getViewState());
    });

    el('btn-tracker').addEventListener('click', function () {
      trackerOpen = !trackerOpen;
      el('card-tracker').classList.toggle('hidden', !trackerOpen);
      el('btn-tracker').classList.toggle('active', trackerOpen);
      el('btn-tracker').setAttribute('aria-pressed', trackerOpen ? 'true' : 'false');
      if (trackerOpen) renderTracker(getViewState());
    });

    el('btn-auto').addEventListener('click', function () {
      var vs = getViewState();
      if (vs.phase === 'idle' || vs.phase === 'waiting') return;
      if (appMode === 'online') {
        net.sendRoom({ type: 'toggle_auto' });
        return;
      }
      var next = !game.state.players[0].autoPlay;
      game.state.players[0].autoPlay = next;
      showToast(next ? '已开启托管出牌' : '已取消托管');
      renderAll(false);
      if (next && game.state.currentSeat === 0) {
        localTurnDeadline = null;
        scheduleNextTurn();
      } else if (!next && game.state.currentSeat === 0) {
        clearAITimer();
        startLocalTurnTimer();
      }
    });

    el('btn-bgm').addEventListener('click', function () {
      Sound.unlock();
      var off = Sound.toggleBgm();
      showToast(off ? '背景音乐已关闭' : '背景音乐已开启', 1200);
      renderHUD(getViewState());
    });

    el('btn-sound').addEventListener('click', function () {
      Sound.unlock();
      var off = Sound.toggleMute();
      showToast(off ? '音效已关闭' : '音效已开启', 1200);
      renderHUD(getViewState());
    });

    el('btn-rules').addEventListener('click', function () {
      el('rules-modal').classList.remove('hidden');
    });

    document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        el(btn.dataset.closeModal).classList.add('hidden');
      });
    });

    el('bid-controls').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-bid]');
      if (!btn || btn.disabled) return;
      handleHumanBid(Number(btn.dataset.bid));
    });

    el('btn-play').addEventListener('click', handleHumanPlay);
    el('btn-pass').addEventListener('click', handleHumanPass);
    el('btn-hint').addEventListener('click', handleHumanHint);
    el('btn-clear').addEventListener('click', handleClearSelection);

    el('arena').addEventListener('dblclick', function (e) {
      if (e.target.closest('.card') || e.target.closest('button') || e.target.closest('.modal-card')) return;
      handleClearSelection();
    });

    window.addEventListener('keydown', function (e) {
      var vs = getViewState();
      if (vs.phase !== 'playing') return;
      if (!el('rules-modal').classList.contains('hidden')) {
        if (e.key === 'Escape') el('rules-modal').classList.add('hidden');
        return;
      }
      if (vs.currentSeat !== 0 || vs.players[0].autoPlay) return;
      var k = e.key.toLowerCase();
      if (k === 'h') {
        e.preventDefault();
        handleHumanHint();
      } else if (k === 'p') {
        e.preventDefault();
        handleHumanPass();
      } else if (k === 'Escape') {
        handleClearSelection();
      } else if (k === ' ' || k === 'Enter') {
        e.preventDefault();
        handleHumanPlay();
      }
    });

    var resizeTimer = null;
    window.addEventListener('resize', function () {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        var vs = getViewState();
        if (vs.phase !== 'idle' && vs.phase !== 'waiting') renderHumanHand(vs, false);
      }, 80);
    });

    bindHandPointerEvents();
  }

  function init() {
    syncRotatedLandscape();
    applyLocalProfile();
    syncProfileUI();
    setupAvatarFallbacks();
    bindEvents();
    refreshReconnectBanner();
    renderAll(false);

    Sound.onLoadProgress(function (pct, status) {
      var box = el('audio-loader');
      var txt = el('audio-loader-text');
      var bar = el('audio-loader-bar');
      if (!box || !txt || !bar) return;
      bar.style.width = pct + '%';
      if (status === 'ready') {
        box.classList.add('ready');
        txt.textContent = '加载完成';
      } else if (status === 'fallback') {
        box.classList.add('ready');
        txt.textContent = '加载完成';
      } else {
        box.classList.remove('ready');
        txt.textContent = '正在加载 ' + pct + '%';
      }
    });

    if (uiClockId) clearInterval(uiClockId);
    uiClockId = setInterval(renderTimersAndOffline, 250);

    // Deep link: ?room=1234
    var params = new URLSearchParams(window.location.search || '');
    var inviteRoom = params.get('room');
    if (inviteRoom) {
      el('join-room-input').value = inviteRoom.toUpperCase();
      el('join-modal').classList.remove('hidden');
    }
  }

  init();
})();
