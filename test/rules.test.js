'use strict';

var assert = require('assert');
var Cards = require('../js/cards.js');
var Rules = require('../js/rules.js');
var AI = require('../js/ai.js');
var Game = require('../js/game.js');

var idSeq = 1;
function c(rank, suit) {
  return {
    id: idSeq++,
    rank: rank,
    suit: rank >= 16 ? 'joker' : (suit || 'spade'),
    label: Cards.RANK_LABELS[rank],
    isRed: suit === 'heart' || suit === 'diamond' || rank === 17,
    isJoker: rank >= 16
  };
}

function h(ranks) {
  var used = {};
  return ranks.map(function (r) {
    var suit = Cards.SUITS[(used[r] = (used[r] || 0) + 1) % 4];
    return c(r, suit);
  });
}

function test(name, fn) {
  fn();
  console.log('✓ ' + name);
}

// 1. Deck integrity
test('deck has 54 unique cards', function () {
  var deck = Cards.createDeck();
  assert.strictEqual(deck.length, 54);
  var ids = {};
  deck.forEach(function (card) {
    assert.ok(!ids[card.id]);
    ids[card.id] = true;
  });
});

// 2. Hand analysis for all 14 hand types
test('analyze single, pair, triple, triple_one, triple_pair', function () {
  assert.strictEqual(Rules.analyzeHand(h([5])).type, 'single');
  assert.strictEqual(Rules.analyzeHand(h([9, 9])).type, 'pair');
  assert.strictEqual(Rules.analyzeHand(h([11, 11, 11])).type, 'triple');
  var t1 = Rules.analyzeHand(h([7, 7, 7, 15]));
  assert.strictEqual(t1.type, 'triple_one');
  assert.strictEqual(t1.mainRank, 7);
  var t2 = Rules.analyzeHand(h([12, 12, 12, 4, 4]));
  assert.strictEqual(t2.type, 'triple_pair');
  assert.strictEqual(t2.mainRank, 12);
});

test('analyze bomb & rocket', function () {
  var bomb = Rules.analyzeHand(h([8, 8, 8, 8]));
  assert.strictEqual(bomb.type, 'bomb');
  assert.strictEqual(bomb.mainRank, 8);
  assert.strictEqual(Rules.analyzeHand(h([16, 17])).type, 'rocket');
  assert.strictEqual(Rules.analyzeHand(h([16, 16])), null); // invalid pair
});

test('analyze straight & reject 2/joker/short straights', function () {
  var s = Rules.analyzeHand(h([3, 4, 5, 6, 7]));
  assert.strictEqual(s.type, 'straight');
  assert.strictEqual(s.length, 5);
  assert.strictEqual(s.mainRank, 7);
  assert.strictEqual(Rules.analyzeHand(h([10, 11, 12, 13, 14])).type, 'straight');
  assert.strictEqual(Rules.analyzeHand(h([11, 12, 13, 14, 15])), null); // 2 not allowed
  assert.strictEqual(Rules.analyzeHand(h([3, 4, 5, 6])), null); // too short
});

test('analyze double straight & reject 2/short', function () {
  var ds = Rules.analyzeHand(h([3, 3, 4, 4, 5, 5]));
  assert.strictEqual(ds.type, 'double_straight');
  assert.strictEqual(ds.seqLen, 3);
  assert.strictEqual(ds.mainRank, 5);
  assert.strictEqual(Rules.analyzeHand(h([13, 13, 14, 14, 15, 15])), null);
  assert.strictEqual(Rules.analyzeHand(h([3, 3, 4, 4])), null);
});

test('analyze airplanes (pure, single wings, pair wings, ambiguous)', function () {
  var ap = Rules.analyzeHand(h([5, 5, 5, 6, 6, 6]));
  assert.strictEqual(ap.type, 'airplane');
  assert.strictEqual(ap.seqLen, 2);

  var aps = Rules.analyzeHand(h([3, 3, 3, 4, 4, 4, 8, 9]));
  assert.strictEqual(aps.type, 'airplane_single');
  assert.strictEqual(aps.seqLen, 2);
  assert.strictEqual(aps.mainRank, 4);

  // Pair as two single wings is allowed
  var aps2 = Rules.analyzeHand(h([3, 3, 3, 4, 4, 4, 9, 9]));
  assert.strictEqual(aps2.type, 'airplane_single');

  // Airplane with pair wings
  var app = Rules.analyzeHand(h([7, 7, 7, 8, 8, 8, 4, 4, 11, 11]));
  assert.strictEqual(app.type, 'airplane_pair');
  assert.strictEqual(app.seqLen, 2);
  assert.strictEqual(app.mainRank, 8);

  // 2s cannot form airplane body
  assert.strictEqual(Rules.analyzeHand(h([14, 14, 14, 15, 15, 15])), null);

  // Ambiguous 12-card 333444555666: primary is pure 4-triple airplane,
  // yet CAN also beat 333444555+789 as a 3-triple airplane with single wings!
  var twelve = h([3, 3, 3, 4, 4, 4, 5, 5, 5, 6, 6, 6]);
  assert.strictEqual(Rules.analyzeHand(twelve).type, 'airplane');
  var target3 = Rules.analyzeHand(h([3, 3, 3, 4, 4, 4, 5, 5, 5, 7, 8, 9]));
  assert.strictEqual(Rules.canBeat(twelve, target3), true);

  // Prevent splitting 4-of-a-kind into triple + same-rank wing
  assert.strictEqual(Rules.analyzeHand(h([3, 3, 3, 3, 4, 4, 4, 8])), null);
});

test('analyze four_two_single & four_two_pair', function () {
  var f1 = Rules.analyzeHand(h([9, 9, 9, 9, 3, 5]));
  assert.strictEqual(f1.type, 'four_two_single');
  assert.strictEqual(f1.mainRank, 9);

  var f2 = Rules.analyzeHand(h([10, 10, 10, 10, 3, 3, 5, 5]));
  assert.strictEqual(f2.type, 'four_two_pair');
  assert.strictEqual(f2.mainRank, 10);

  // Two quads treated as four_two_pair (higher quad main)
  var f3 = Rules.analyzeHand(h([4, 4, 4, 4, 9, 9, 9, 9]));
  assert.strictEqual(f3.type, 'four_two_pair');
  assert.strictEqual(f3.mainRank, 9);
});

// 3. Beating rules
test('comparison & bomb/rocket hierarchy', function () {
  var s5 = Rules.analyzeHand(h([5]));
  var s6 = h([6]);
  var b3 = h([3, 3, 3, 3]);
  var b4 = h([4, 4, 4, 4]);
  var rk = h([16, 17]);

  assert.strictEqual(Rules.canBeat(s6, s5), true);
  assert.strictEqual(Rules.canBeat(h([5]), s5), false);
  assert.strictEqual(Rules.canBeat(b3, s5), true);
  assert.strictEqual(Rules.canBeat(b4, Rules.analyzeHand(b3)), true);
  assert.strictEqual(Rules.canBeat(b3, Rules.analyzeHand(b4)), false);
  assert.strictEqual(Rules.canBeat(rk, Rules.analyzeHand(b4)), true);
  assert.strictEqual(Rules.canBeat(b4, Rules.analyzeHand(rk)), false);

  // Straight lengths must match
  var st5 = Rules.analyzeHand(h([3, 4, 5, 6, 7]));
  assert.strictEqual(Rules.canBeat(h([4, 5, 6, 7, 8, 9]), st5), false);
  assert.strictEqual(Rules.canBeat(h([4, 5, 6, 7, 8]), st5), true);
});

// 4. Beating moves generator
test('findBeatingMoves produces valid beating moves and respects bombs', function () {
  var hand = h([3, 3, 4, 4, 5, 5, 8, 8, 8, 8, 16, 17]);
  var target = Rules.analyzeHand(h([3, 4, 5, 6, 7]));
  var moves = Rules.findBeatingMoves(hand, target, { includeBombs: true });
  assert.ok(moves.length >= 2);
  moves.forEach(function (m) {
    assert.strictEqual(Rules.canBeat(m.cards, target), true);
  });
});

// 5. Full AI self-play simulation (200 complete rounds!)
test('simulate 200 full AI-vs-AI-vs-AI games without rule errors', function () {
  var landlordWins = 0;
  var farmerWins = 0;
  var springs = 0;
  var antiSprings = 0;
  var totalBombs = 0;

  for (var round = 0; round < 200; round++) {
    var g = Game.createGame();
    g.startNewRound(false);
    var safety = 0;
    while (g.state.phase !== 'gameover') {
      safety++;
      assert.ok(safety < 400, 'Infinite loop detected in round ' + round);
      var seat = g.state.currentSeat;
      if (g.state.phase === 'bidding') {
        var bid = g.computeAIBid(seat);
        var bRes = g.submitBid(seat, bid);
        assert.strictEqual(bRes.ok, true, 'Invalid AI bid: ' + JSON.stringify(bRes));
        if (bRes.event === 'redeal') {
          g.startNewRound(true);
        }
      } else if (g.state.phase === 'playing') {
        var move = g.computeAIPlay(seat);
        if (move && move.cards && move.cards.length > 0) {
          var pRes = g.playCards(seat, move.cards);
          assert.strictEqual(
            pRes.ok,
            true,
            'Invalid AI play in round ' + round + ': ' + Cards.formatCards(move.cards) + ' reason=' + pRes.reason
          );
        } else {
          var passRes = g.passTurn(seat);
          assert.strictEqual(passRes.ok, true, 'Invalid AI pass in round ' + round);
        }
      }
    }
    var r = g.state.result;
    assert.ok(r);
    assert.strictEqual(r.deltas[0] + r.deltas[1] + r.deltas[2], 0, 'Zero-sum check failed');
    if (r.winnerRole === 'landlord') landlordWins++;
    else farmerWins++;
    if (r.spring) springs++;
    if (r.antiSpring) antiSprings++;
    totalBombs += r.bombCount;
  }

  console.log(
    '  Stats (200 rounds): Landlord ' +
      landlordWins +
      ', Farmers ' +
      farmerWins +
      ', Bombs ' +
      totalBombs +
      ', Springs ' +
      springs +
      ', AntiSprings ' +
      antiSprings
  );
});

test('sortPlayedCards orders big cards left-to-right', function () {
  var st = h([3, 4, 5, 6, 7]);
  var stSorted = Cards.sortPlayedCards(st, Rules.analyzeHand(st));
  assert.deepStrictEqual(stSorted.map(function (card) { return card.rank; }), [7, 6, 5, 4, 3]);

  var ds = h([3, 3, 4, 4, 5, 5]);
  var dsSorted = Cards.sortPlayedCards(ds, Rules.analyzeHand(ds));
  assert.deepStrictEqual(dsSorted.map(function (card) { return card.rank; }), [5, 5, 4, 4, 3, 3]);

  var t1 = h([4, 7, 7, 7]);
  var t1Sorted = Cards.sortPlayedCards(t1, Rules.analyzeHand(t1));
  assert.deepStrictEqual(t1Sorted.map(function (card) { return card.rank; }), [7, 7, 7, 4]);

  var ap = h([3, 3, 3, 4, 4, 4, 5, 9]);
  var apSorted = Cards.sortPlayedCards(ap, Rules.analyzeHand(ap));
  assert.deepStrictEqual(apSorted.map(function (card) { return card.rank; }), [4, 4, 4, 3, 3, 3, 9, 5]);
});

console.log('\nAll Dou Dizhu tests passed!');
