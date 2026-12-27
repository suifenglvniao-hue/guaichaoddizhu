(function (root) {
  'use strict';

  var Cards =
    typeof module !== 'undefined' && module.exports
      ? require('./cards.js')
      : root.DDZ.Cards;
  var Rules =
    typeof module !== 'undefined' && module.exports
      ? require('./rules.js')
      : root.DDZ.Rules;
  var AI =
    typeof module !== 'undefined' && module.exports
      ? require('./ai.js')
      : root.DDZ.AI;

  var STORAGE_KEY = 'ddz_save_v1';
  var STARTING_BEANS = 10000;
  var UNIT_BEANS = 100;

  var DEFAULT_PLAYERS = [
    { id: 0, name: '我', avatar: 'assets/avatar-farmer-boy.jpg', isHuman: true, title: '牌友' },
    { id: 1, name: '阿花', avatar: 'assets/avatar-farmer-girl.jpg', isHuman: false, title: '茶馆小妹' },
    { id: 2, name: '王掌柜', avatar: 'assets/avatar-landlord.jpg', isHuman: false, title: '镇上掌柜' }
  ];

  // Turn order: counter-clockwise (0 = bottom human -> 1 = right AI -> 2 = left AI -> 0)
  function nextSeat(seat) {
    return (seat + 1) % 3;
  }

  function loadStats() {
    var fallback = {
      beans: STARTING_BEANS,
      wins: 0,
      losses: 0,
      streak: 0,
      aiBeans: [STARTING_BEANS, STARTING_BEANS, STARTING_BEANS]
    };
    if (typeof localStorage === 'undefined') return fallback;
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      return {
        beans: typeof parsed.beans === 'number' ? parsed.beans : STARTING_BEANS,
        wins: parsed.wins || 0,
        losses: parsed.losses || 0,
        streak: parsed.streak || 0,
        aiBeans: Array.isArray(parsed.aiBeans) && parsed.aiBeans.length === 3
          ? parsed.aiBeans
          : [STARTING_BEANS, STARTING_BEANS, STARTING_BEANS]
      };
    } catch (e) {
      return fallback;
    }
  }

  function saveStats(stats) {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(stats));
    } catch (e) {}
  }

  function createGame() {
    var stats = loadStats();

    var state = {
      phase: 'idle', // idle | dealing | bidding | playing | gameover
      players: DEFAULT_PLAYERS.map(function (p, idx) {
        return {
          id: p.id,
          name: p.name,
          avatar: p.avatar,
          isHuman: p.isHuman,
          title: p.title,
          hand: [],
          role: null, // 'landlord' | 'farmer'
          beans: idx === 0 ? stats.beans : stats.aiBeans[idx] || STARTING_BEANS,
          bid: null, // null | 0 | 1 | 2 | 3
          lastAction: null, // { type: 'play' | 'pass' | 'bid', cards, hand, text }
          playCount: 0,
          autoPlay: false
        };
      }),
      bottomCards: [],
      bottomRevealed: false,
      currentSeat: 0,
      bidStartSeat: 0,
      bidTurnsTaken: 0,
      highestBid: 0,
      highestBidder: -1,
      landlordSeat: -1,
      lastPlaySeat: -1,
      lastPlayHand: null,
      lastPlayCards: [],
      passCount: 0,
      baseScore: 1,
      multiplier: 1,
      bombCount: 0,
      playedCounts: {}, // rank -> count played so far
      redealCount: 0,
      result: null, // settlement object
      stats: stats
    };

    function resetPlayedTracker() {
      state.playedCounts = {};
      for (var r = 3; r <= 17; r++) state.playedCounts[r] = 0;
    }

    function recordPlayed(cards) {
      for (var i = 0; i < cards.length; i++) {
        var r = cards[i].rank;
        state.playedCounts[r] = (state.playedCounts[r] || 0) + 1;
      }
    }

    function startNewRound(isRedeal) {
      var deck = Cards.shuffle(Cards.createDeck());
      for (var i = 0; i < 3; i++) {
        state.players[i].hand = [];
        state.players[i].role = null;
        state.players[i].bid = null;
        state.players[i].lastAction = null;
        state.players[i].playCount = 0;
        if (!isRedeal) state.players[i].autoPlay = false;
      }
      state.players[0].hand = Cards.sortCardsDesc(deck.slice(0, 17));
      state.players[1].hand = Cards.sortCardsDesc(deck.slice(17, 34));
      state.players[2].hand = Cards.sortCardsDesc(deck.slice(34, 51));
      state.bottomCards = Cards.sortCardsDesc(deck.slice(51, 54));
      state.bottomRevealed = false;
      state.bidStartSeat = Math.floor(Math.random() * 3);
      state.currentSeat = state.bidStartSeat;
      state.bidTurnsTaken = 0;
      state.highestBid = 0;
      state.highestBidder = -1;
      state.landlordSeat = -1;
      state.lastPlaySeat = -1;
      state.lastPlayHand = null;
      state.lastPlayCards = [];
      state.passCount = 0;
      state.baseScore = 1;
      state.multiplier = 1;
      state.bombCount = 0;
      state.result = null;
      state.redealCount = isRedeal ? state.redealCount + 1 : 0;
      state.phase = 'bidding';
      resetPlayedTracker();
      return state;
    }

    function assignLandlord(seat, bidScore) {
      state.landlordSeat = seat;
      state.baseScore = Math.max(1, bidScore);
      state.bottomRevealed = true;
      for (var i = 0; i < 3; i++) {
        state.players[i].role = i === seat ? 'landlord' : 'farmer';
        state.players[i].lastAction = null;
      }
      state.players[seat].hand = Cards.sortCardsDesc(
        state.players[seat].hand.concat(state.bottomCards)
      );
      state.currentSeat = seat;
      state.lastPlaySeat = -1;
      state.lastPlayHand = null;
      state.lastPlayCards = [];
      state.passCount = 0;
      state.phase = 'playing';
      return { assigned: true, landlordSeat: seat, baseScore: state.baseScore };
    }

    function submitBid(seat, score) {
      if (state.phase !== 'bidding' || seat !== state.currentSeat) {
        return { ok: false, reason: 'not_your_turn' };
      }
      if (score !== 0 && (score < 1 || score > 3 || score <= state.highestBid)) {
        return { ok: false, reason: 'invalid_bid' };
      }

      var p = state.players[seat];
      p.bid = score;
      p.lastAction = {
        type: 'bid',
        score: score,
        text: score === 0 ? '不叫' : score + '分'
      };
      state.bidTurnsTaken++;

      if (score > state.highestBid) {
        state.highestBid = score;
        state.highestBidder = seat;
        state.baseScore = score;
      }

      // Calling 3 immediately claims landlord
      if (score === 3) {
        var res3 = assignLandlord(seat, 3);
        return { ok: true, score: score, event: 'landlord_assigned', data: res3 };
      }

      // All 3 players had a turn
      if (state.bidTurnsTaken >= 3) {
        if (state.highestBidder !== -1) {
          var resDone = assignLandlord(state.highestBidder, state.highestBid);
          return { ok: true, score: score, event: 'landlord_assigned', data: resDone };
        }
        // Nobody called — redeal (if redealt 3 times already, force starter as 1-point landlord)
        if (state.redealCount >= 2) {
          var resForce = assignLandlord(state.bidStartSeat, 1);
          return { ok: true, score: score, event: 'landlord_assigned', data: resForce, forced: true };
        }
        return { ok: true, score: score, event: 'redeal' };
      }

      state.currentSeat = nextSeat(seat);
      return { ok: true, score: score, event: 'next_bid' };
    }

    function isLeading(seat) {
      return state.lastPlaySeat === -1 || state.lastPlaySeat === seat;
    }

    function buildAIContext(seat) {
      var me = state.players[seat];
      var nSeat = nextSeat(seat);
      var lastSeat = state.lastPlaySeat;
      var enemyMin = 20;
      var allyCount = 20;
      for (var i = 0; i < 3; i++) {
        if (i === seat) continue;
        if (state.players[i].role === me.role) {
          allyCount = Math.min(allyCount, state.players[i].hand.length);
        } else {
          enemyMin = Math.min(enemyMin, state.players[i].hand.length);
        }
      }
      return {
        role: me.role,
        enemyMinCount: enemyMin,
        allyCount: allyCount,
        nextIsEnemy: state.players[nSeat].role !== me.role,
        lastPlayIsAlly: lastSeat !== -1 && lastSeat !== seat && state.players[lastSeat].role === me.role,
        lastPlayerCount: lastSeat !== -1 ? state.players[lastSeat].hand.length : 20
      };
    }

    function settleRound(winnerSeat) {
      var winnerRole = state.players[winnerSeat].role;
      var landlord = state.players[state.landlordSeat];
      var farmers = state.players.filter(function (p) {
        return p.role === 'farmer';
      });

      var spring = false;
      var antiSpring = false;

      if (winnerRole === 'landlord') {
        if (farmers[0].playCount === 0 && farmers[1].playCount === 0) {
          spring = true;
          state.multiplier *= 2;
        }
      } else {
        if (landlord.playCount <= 1) {
          antiSpring = true;
          state.multiplier *= 2;
        }
      }

      var stake = state.baseScore * state.multiplier * UNIT_BEANS;
      var deltas = [0, 0, 0];
      for (var i = 0; i < 3; i++) {
        var p = state.players[i];
        var isWinner = p.role === winnerRole;
        var amount = p.role === 'landlord' ? stake * 2 : stake;
        deltas[i] = isWinner ? amount : -amount;
        p.beans = Math.max(0, p.beans + deltas[i]);
      }

      // Persist human stats
      var humanWon = state.players[0].role === winnerRole;
      state.stats.beans = state.players[0].beans;
      state.stats.aiBeans = state.players.map(function (p) {
        return p.beans;
      });
      if (humanWon) {
        state.stats.wins += 1;
        state.stats.streak = Math.max(1, state.stats.streak + 1);
      } else {
        state.stats.losses += 1;
        state.stats.streak = 0;
      }
      saveStats(state.stats);

      state.phase = 'gameover';
      state.result = {
        winnerSeat: winnerSeat,
        winnerRole: winnerRole,
        humanWon: humanWon,
        baseScore: state.baseScore,
        multiplier: state.multiplier,
        bombCount: state.bombCount,
        spring: spring,
        antiSpring: antiSpring,
        stake: stake,
        deltas: deltas
      };
      return state.result;
    }

    function playCards(seat, cards) {
      if (state.phase !== 'playing' || seat !== state.currentSeat) {
        return { ok: false, reason: 'not_your_turn' };
      }
      var p = state.players[seat];
      var leading = isLeading(seat);
      var target = leading ? null : state.lastPlayHand;
      var matched = Rules.matchPlay(cards, target);
      if (!matched) {
        return {
          ok: false,
          reason: leading ? 'invalid_hand' : 'cannot_beat'
        };
      }

      // Verify ownership
      var handIds = {};
      for (var hi = 0; hi < p.hand.length; hi++) handIds[p.hand[hi].id] = true;
      for (var ci = 0; ci < cards.length; ci++) {
        if (!handIds[cards[ci].id]) return { ok: false, reason: 'card_not_in_hand' };
      }

      var sortedPlayed = Cards.sortPlayedCards(cards, matched);
      p.hand = Cards.removeCards(p.hand, sortedPlayed);
      p.playCount += 1;
      p.lastAction = {
        type: 'play',
        cards: sortedPlayed,
        hand: matched,
        text: Rules.getHandDisplayName(matched)
      };

      recordPlayed(sortedPlayed);
      state.lastPlaySeat = seat;
      state.lastPlayHand = matched;
      state.lastPlayCards = sortedPlayed;
      state.passCount = 0;

      var doubled = false;
      if (matched.type === 'bomb' || matched.type === 'rocket') {
        state.multiplier *= 2;
        state.bombCount += 1;
        doubled = true;
      }

      // Check victory
      if (p.hand.length === 0) {
        var result = settleRound(seat);
        return {
          ok: true,
          hand: matched,
          cards: sortedPlayed,
          doubled: doubled,
          event: 'gameover',
          result: result
        };
      }

      state.currentSeat = nextSeat(seat);
      return {
        ok: true,
        hand: matched,
        cards: sortedPlayed,
        doubled: doubled,
        remaining: p.hand.length,
        event: 'played'
      };
    }

    function passTurn(seat) {
      if (state.phase !== 'playing' || seat !== state.currentSeat) {
        return { ok: false, reason: 'not_your_turn' };
      }
      if (isLeading(seat)) {
        return { ok: false, reason: 'must_lead' };
      }
      var p = state.players[seat];
      p.lastAction = {
        type: 'pass',
        text: '不出'
      };
      state.passCount += 1;
      var nxt = nextSeat(seat);
      var newTrick = false;
      if (state.passCount >= 2 || nxt === state.lastPlaySeat) {
        newTrick = true;
        state.currentSeat = state.lastPlaySeat;
        state.lastPlayHand = null;
        state.lastPlayCards = [];
        state.lastPlaySeat = -1;
        state.passCount = 0;
      } else {
        state.currentSeat = nxt;
      }
      return { ok: true, event: newTrick ? 'new_trick' : 'passed' };
    }

    function getRemainingCountsForSeat(viewerSeat) {
      // Unplayed cards from viewer's perspective (excludes played + viewer's own hand)
      var viewerCounts = Cards.countByRank(state.players[viewerSeat].hand);
      var rem = {};
      for (var r = 3; r <= 17; r++) {
        var total = r >= 16 ? 1 : 4;
        rem[r] = Math.max(0, total - (state.playedCounts[r] || 0) - (viewerCounts[r] || 0));
      }
      return rem;
    }

    function claimRelief() {
      var bonus = 5000;
      state.players[0].beans += bonus;
      state.stats.beans = state.players[0].beans;
      saveStats(state.stats);
      return bonus;
    }

    function computeAIBid(seat) {
      return AI.decideBid(state.players[seat].hand, state.highestBid);
    }

    function computeAIPlay(seat) {
      var target = isLeading(seat) ? null : state.lastPlayHand;
      var ctx = buildAIContext(seat);
      return AI.decidePlay(state.players[seat].hand, target, ctx);
    }

    return {
      state: state,
      startNewRound: startNewRound,
      submitBid: submitBid,
      playCards: playCards,
      passTurn: passTurn,
      isLeading: isLeading,
      getRemainingCountsForSeat: getRemainingCountsForSeat,
      computeAIBid: computeAIBid,
      computeAIPlay: computeAIPlay,
      claimRelief: claimRelief,
      nextSeat: nextSeat,
      UNIT_BEANS: UNIT_BEANS
    };
  }

  var Game = {
    createGame: createGame,
    STARTING_BEANS: STARTING_BEANS,
    UNIT_BEANS: UNIT_BEANS
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Game;
  }
  root.DDZ = root.DDZ || {};
  root.DDZ.Game = Game;
})(typeof window !== 'undefined' ? window : globalThis);
