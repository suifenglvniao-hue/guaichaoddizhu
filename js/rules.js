(function (root) {
  'use strict';

  var Cards =
    typeof module !== 'undefined' && module.exports
      ? require('./cards.js')
      : root.DDZ.Cards;

  var TYPE_NAMES = {
    single: '单张',
    pair: '对子',
    triple: '三不带',
    triple_one: '三带一',
    triple_pair: '三带二',
    straight: '顺子',
    double_straight: '连对',
    airplane: '飞机',
    airplane_single: '飞机带单',
    airplane_pair: '飞机带对',
    four_two_single: '四带二',
    four_two_pair: '四带两对',
    bomb: '炸弹',
    rocket: '王炸'
  };

  function getSortedNumericRanks(counts) {
    return Object.keys(counts)
      .map(Number)
      .sort(function (a, b) {
        return a - b;
      });
  }

  function isConsecutive(ranks, maxRank) {
    if (ranks.length === 0) return false;
    if (ranks[ranks.length - 1] > maxRank) return false;
    for (var i = 1; i < ranks.length; i++) {
      if (ranks[i] !== ranks[i - 1] + 1) return false;
    }
    return true;
  }

  function findConsecutiveTripleRuns(counts, exactLen) {
    var eligible = [];
    for (var r = 3; r <= 14; r++) {
      if ((counts[r] || 0) >= 3) eligible.push(r);
    }
    var runs = [];
    var i = 0;
    while (i < eligible.length) {
      var j = i;
      while (j + 1 < eligible.length && eligible[j + 1] === eligible[j] + 1) {
        j++;
      }
      var segLen = j - i + 1;
      if (segLen >= exactLen) {
        for (var start = i; start + exactLen - 1 <= j; start++) {
          var run = [];
          for (var k = 0; k < exactLen; k++) {
            run.push(eligible[start + k]);
          }
          runs.push(run);
        }
      }
      i = j + 1;
    }
    // Highest ending rank first
    runs.sort(function (a, b) {
      return b[b.length - 1] - a[a.length - 1];
    });
    return runs;
  }

  // Returns ALL valid interpretations of `cards` (handles rare ambiguous hands like
  // 333444555666 being a 4-triple pure airplane OR a 3-triple airplane with 333/666 wings,
  // and 33334444 being four-with-two-pairs).
  function getHandInterpretations(cards) {
    if (!cards || cards.length === 0) return [];
    var len = cards.length;
    var counts = Cards.countByRank(cards);
    var ranks = getSortedNumericRanks(counts);
    var results = [];

    // 1. Single
    if (len === 1) {
      results.push({
        type: 'single',
        mainRank: ranks[0],
        length: 1,
        seqLen: 1,
        label: TYPE_NAMES.single
      });
      return results;
    }

    // 2. Rocket or Pair
    if (len === 2) {
      if (counts[16] === 1 && counts[17] === 1) {
        results.push({
          type: 'rocket',
          mainRank: 17,
          length: 2,
          seqLen: 1,
          label: TYPE_NAMES.rocket
        });
      } else if (ranks.length === 1 && ranks[0] <= 15) {
        results.push({
          type: 'pair',
          mainRank: ranks[0],
          length: 2,
          seqLen: 1,
          label: TYPE_NAMES.pair
        });
      }
      return results;
    }

    // 3. Triple
    if (len === 3) {
      if (ranks.length === 1 && ranks[0] <= 15) {
        results.push({
          type: 'triple',
          mainRank: ranks[0],
          length: 3,
          seqLen: 1,
          label: TYPE_NAMES.triple
        });
      }
      return results;
    }

    // 4. Bomb or Triple + 1
    if (len === 4) {
      if (ranks.length === 1 && ranks[0] <= 15) {
        results.push({
          type: 'bomb',
          mainRank: ranks[0],
          length: 4,
          seqLen: 1,
          label: TYPE_NAMES.bomb
        });
      } else if (ranks.length === 2) {
        for (var a = 0; a < ranks.length; a++) {
          if (counts[ranks[a]] === 3) {
            results.push({
              type: 'triple_one',
              mainRank: ranks[a],
              bodyRanks: [ranks[a]],
              length: 4,
              seqLen: 1,
              label: TYPE_NAMES.triple_one
            });
          }
        }
      }
      return results;
    }

    // 5. Triple + Pair (or 5-card straight checked below)
    if (len === 5 && ranks.length === 2) {
      var tripleRank = null;
      var pairRank = null;
      for (var b = 0; b < ranks.length; b++) {
        if (counts[ranks[b]] === 3) tripleRank = ranks[b];
        if (counts[ranks[b]] === 2) pairRank = ranks[b];
      }
      if (tripleRank !== null && pairRank !== null) {
        results.push({
          type: 'triple_pair',
          mainRank: tripleRank,
          bodyRanks: [tripleRank],
          length: 5,
          seqLen: 1,
          label: TYPE_NAMES.triple_pair
        });
      }
    }

    // 6. Straight (5+ consecutive singles, max A=14)
    if (len >= 5 && ranks.length === len && isConsecutive(ranks, 14)) {
      results.push({
        type: 'straight',
        mainRank: ranks[ranks.length - 1],
        startRank: ranks[0],
        length: len,
        seqLen: len,
        label: TYPE_NAMES.straight
      });
    }

    // 7. Double Straight (3+ consecutive pairs, max A=14)
    if (len >= 6 && len % 2 === 0 && ranks.length === len / 2) {
      var allPairs = ranks.every(function (r) {
        return counts[r] === 2;
      });
      if (allPairs && isConsecutive(ranks, 14)) {
        results.push({
          type: 'double_straight',
          mainRank: ranks[ranks.length - 1],
          startRank: ranks[0],
          length: len,
          seqLen: ranks.length,
          label: TYPE_NAMES.double_straight
        });
      }
    }

    // 8. Pure Airplane (2+ consecutive triples, max A=14)
    if (len >= 6 && len % 3 === 0 && ranks.length === len / 3) {
      var allTriples = ranks.every(function (r) {
        return counts[r] === 3;
      });
      if (allTriples && isConsecutive(ranks, 14)) {
        results.push({
          type: 'airplane',
          mainRank: ranks[ranks.length - 1],
          startRank: ranks[0],
          bodyRanks: ranks.slice(),
          length: len,
          seqLen: ranks.length,
          label: TYPE_NAMES.airplane
        });
      }
    }

    // 9. Four with two singles (6 cards)
    if (len === 6) {
      for (var c = 0; c < ranks.length; c++) {
        if (counts[ranks[c]] === 4) {
          results.push({
            type: 'four_two_single',
            mainRank: ranks[c],
            bodyRanks: [ranks[c]],
            length: 6,
            seqLen: 1,
            label: TYPE_NAMES.four_two_single
          });
          break;
        }
      }
    }

    // 10. Four with two pairs (8 cards)
    if (len === 8) {
      var quadRanks = ranks.filter(function (r) {
        return counts[r] === 4;
      });
      if (quadRanks.length === 2) {
        // e.g. 3333 4444 -> higher quad is main
        var highQuad = Math.max(quadRanks[0], quadRanks[1]);
        results.push({
          type: 'four_two_pair',
          mainRank: highQuad,
          bodyRanks: [highQuad],
          length: 8,
          seqLen: 1,
          label: TYPE_NAMES.four_two_pair
        });
      } else if (quadRanks.length === 1) {
        var qr = quadRanks[0];
        var restEven = ranks.every(function (r) {
          return r === qr || counts[r] === 2;
        });
        if (restEven) {
          results.push({
            type: 'four_two_pair',
            mainRank: qr,
            bodyRanks: [qr],
            length: 8,
            seqLen: 1,
            label: TYPE_NAMES.four_two_pair
          });
        }
      }
    }

    // 11. Airplane with single wings (4 * k cards, k >= 2)
    // Wing cards must not reuse a rank inside the airplane body (no splitting a 4-of-a-kind
    // into triple-body + wing of the same rank).
    if (len >= 8 && len % 4 === 0) {
      var ks = len / 4;
      var sRuns = findConsecutiveTripleRuns(counts, ks);
      for (var si = 0; si < sRuns.length; si++) {
        var sRun = sRuns[si];
        var validSingleWings = true;
        var wingCount = 0;
        for (var sr = 0; sr < sRun.length; sr++) {
          if (counts[sRun[sr]] !== 3) {
            validSingleWings = false;
            break;
          }
        }
        if (validSingleWings) {
          var sSet = {};
          for (var sx = 0; sx < sRun.length; sx++) sSet[sRun[sx]] = true;
          for (var sri = 0; sri < ranks.length; sri++) {
            if (!sSet[ranks[sri]]) wingCount += counts[ranks[sri]];
          }
          if (wingCount === ks) {
            results.push({
              type: 'airplane_single',
              mainRank: sRun[sRun.length - 1],
              startRank: sRun[0],
              bodyRanks: sRun.slice(),
              length: len,
              seqLen: ks,
              label: TYPE_NAMES.airplane_single
            });
          }
        }
      }
    }

    // 12. Airplane with pair wings (5 * k cards, k >= 2)
    if (len >= 10 && len % 5 === 0) {
      var kp = len / 5;
      var pRuns = findConsecutiveTripleRuns(counts, kp);
      for (var pi = 0; pi < pRuns.length; pi++) {
        var pRun = pRuns[pi];
        var pSet = {};
        var bodyExact = true;
        for (var pr = 0; pr < pRun.length; pr++) {
          pSet[pRun[pr]] = true;
          if (counts[pRun[pr]] !== 3) {
            bodyExact = false;
            break;
          }
        }
        if (!bodyExact) continue;
        var pairWingsOk = true;
        var pairUnits = 0;
        for (var pri = 0; pri < ranks.length; pri++) {
          var rr = ranks[pri];
          if (pSet[rr]) continue;
          if (counts[rr] % 2 !== 0) {
            pairWingsOk = false;
            break;
          }
          pairUnits += counts[rr] / 2;
        }
        if (pairWingsOk && pairUnits === kp) {
          results.push({
            type: 'airplane_pair',
            mainRank: pRun[pRun.length - 1],
            startRank: pRun[0],
            bodyRanks: pRun.slice(),
            length: len,
            seqLen: kp,
            label: TYPE_NAMES.airplane_pair
          });
        }
      }
    }

    return results;
  }

  // Canonical primary hand analysis
  function analyzeHand(cards) {
    var list = getHandInterpretations(cards);
    if (list.length === 0) return null;
    // Precedence: rocket > bomb > pure airplane > double_straight > straight > four_two > airplane_wings > triple > pair > single
    var priority = {
      rocket: 1,
      bomb: 2,
      airplane: 3,
      double_straight: 4,
      straight: 5,
      four_two_pair: 6,
      four_two_single: 7,
      airplane_pair: 8,
      airplane_single: 9,
      triple_pair: 10,
      triple_one: 11,
      triple: 12,
      pair: 13,
      single: 14
    };
    list.sort(function (a, b) {
      var pa = priority[a.type] || 99;
      var pb = priority[b.type] || 99;
      if (pa !== pb) return pa - pb;
      return b.mainRank - a.mainRank;
    });
    return list[0];
  }

  function handBeats(candidate, target) {
    if (!candidate) return false;
    if (!target) return true;
    if (candidate.type === 'rocket') return true;
    if (target.type === 'rocket') return false;
    if (candidate.type === 'bomb') {
      if (target.type === 'bomb') return candidate.mainRank > target.mainRank;
      return true;
    }
    if (target.type === 'bomb') return false;
    if (candidate.type !== target.type) return false;
    if (candidate.length !== target.length) return false;
    if (candidate.seqLen !== target.seqLen) return false;
    return candidate.mainRank > target.mainRank;
  }

  // Given raw cards and target hand, return the best matching valid interpretation that beats target (or null)
  function matchPlay(cards, target) {
    if (!cards || cards.length === 0) return null;
    if (!target) return analyzeHand(cards);
    var interps = getHandInterpretations(cards);
    var best = null;
    for (var i = 0; i < interps.length; i++) {
      if (handBeats(interps[i], target)) {
        if (!best || interps[i].mainRank < best.mainRank) {
          best = interps[i];
        }
      }
    }
    return best;
  }

  function canBeat(cards, target) {
    return matchPlay(cards, target) !== null;
  }

  // Helper: pick `k` lowest cards from `pool` excluding ranks in `excludedSet`, avoiding bombs/rocket unless needed
  function pickSingleWings(groups, counts, excludedSet, k, avoidBombs) {
    var availableRanks = getSortedNumericRanks(counts).filter(function (r) {
      return !excludedSet[r];
    });
    var chosen = [];
    // Order: singles first, then pairs, then triples, then bombs (if allowed)
    var buckets = [[], [], [], []];
    for (var i = 0; i < availableRanks.length; i++) {
      var r = availableRanks[i];
      var cnt = counts[r];
      if (cnt === 1 && r < 16) buckets[0].push(r);
      else if (cnt === 2) buckets[1].push(r);
      else if (cnt === 3) buckets[2].push(r);
      else if (cnt === 1 && r >= 16) buckets[2].push(r); // jokers saved until later
      else if (cnt === 4 && !avoidBombs) buckets[3].push(r);
    }

    // Avoid splitting rocket unless necessary
    var hasRocket = counts[16] === 1 && counts[17] === 1;
    var flatten = [];
    for (var b = 0; b < buckets.length; b++) {
      for (var j = 0; j < buckets[b].length; j++) {
        var rk = buckets[b][j];
        if (avoidBombs && hasRocket && (rk === 16 || rk === 17)) continue;
        var takeMax = counts[rk];
        for (var t = 0; t < takeMax; t++) flatten.push(rk);
      }
    }
    if (flatten.length < k && hasRocket && avoidBombs) {
      // Allow jokers as fallback only if no other wings exist
      flatten.push(16, 17);
    }
    if (flatten.length < k) return null;

    var usedIdx = {};
    for (var n = 0; n < k; n++) {
      var rank = flatten[n];
      var idx = usedIdx[rank] || 0;
      chosen.push(groups[rank][idx]);
      usedIdx[rank] = idx + 1;
    }
    return chosen;
  }

  function pickPairWings(groups, counts, excludedSet, k, avoidBombs) {
    var availableRanks = getSortedNumericRanks(counts).filter(function (r) {
      return !excludedSet[r] && counts[r] >= 2;
    });
    var buckets = [[], [], []];
    for (var i = 0; i < availableRanks.length; i++) {
      var r = availableRanks[i];
      if (counts[r] === 2) buckets[0].push(r);
      else if (counts[r] === 3) buckets[1].push(r);
      else if (counts[r] === 4 && !avoidBombs) buckets[2].push(r);
    }
    var pairList = [];
    for (var b = 0; b < buckets.length; b++) {
      for (var j = 0; j < buckets[b].length; j++) {
        var rk = buckets[b][j];
        pairList.push(rk);
        if (counts[rk] === 4 && !avoidBombs) {
          pairList.push(rk);
        }
      }
    }
    if (pairList.length < k) return null;
    var chosen = [];
    var usedIdx = {};
    for (var n = 0; n < k; n++) {
      var rank = pairList[n];
      var idx = usedIdx[rank] || 0;
      chosen.push(groups[rank][idx], groups[rank][idx + 1]);
      usedIdx[rank] = idx + 2;
    }
    return chosen;
  }

  function collectBombsAndRocket(groups, counts, minBombRank, includeRocket) {
    var moves = [];
    var ranks = getSortedNumericRanks(counts);
    for (var i = 0; i < ranks.length; i++) {
      var r = ranks[i];
      if (counts[r] === 4 && r > minBombRank) {
        var cards = groups[r].slice(0, 4);
        moves.push({
          cards: cards,
          hand: {
            type: 'bomb',
            mainRank: r,
            length: 4,
            seqLen: 1,
            label: TYPE_NAMES.bomb
          }
        });
      }
    }
    if (includeRocket && counts[16] === 1 && counts[17] === 1) {
      moves.push({
        cards: [groups[16][0], groups[17][0]],
        hand: {
          type: 'rocket',
          mainRank: 17,
          length: 2,
          seqLen: 1,
          label: TYPE_NAMES.rocket
        }
      });
    }
    return moves;
  }

  // Find all legal plays that beat `target`. Each item: { cards, hand, breaksBomb }
  function findBeatingMoves(handCards, target, options) {
    var opts = options || {};
    var includeBombs = opts.includeBombs !== false;
    var groups = Cards.groupByRank(handCards);
    var counts = Cards.countByRank(handCards);
    var ranks = getSortedNumericRanks(counts);
    var moves = [];

    if (!target) return moves;
    if (target.type === 'rocket') return moves;

    function pushMove(cards, handInfo) {
      // Detect whether any card in `cards` comes from a 4-of-a-kind or rocket (except bombs/rocket themselves)
      var breaksBomb = false;
      if (handInfo.type !== 'bomb' && handInfo.type !== 'rocket') {
        var hasRocket = counts[16] === 1 && counts[17] === 1;
        for (var i = 0; i < cards.length; i++) {
          var r = cards[i].rank;
          if (counts[r] === 4 || (hasRocket && (r === 16 || r === 17))) {
            breaksBomb = true;
            break;
          }
        }
      }
      moves.push({ cards: cards, hand: handInfo, breaksBomb: breaksBomb });
    }

    if (target.type === 'single') {
      for (var i = 0; i < ranks.length; i++) {
        var r = ranks[i];
        if (r > target.mainRank) {
          pushMove([groups[r][0]], {
            type: 'single',
            mainRank: r,
            length: 1,
            seqLen: 1,
            label: TYPE_NAMES.single
          });
        }
      }
    } else if (target.type === 'pair') {
      for (var i2 = 0; i2 < ranks.length; i2++) {
        var r2 = ranks[i2];
        if (counts[r2] >= 2 && r2 > target.mainRank) {
          pushMove(groups[r2].slice(0, 2), {
            type: 'pair',
            mainRank: r2,
            length: 2,
            seqLen: 1,
            label: TYPE_NAMES.pair
          });
        }
      }
    } else if (target.type === 'triple') {
      for (var i3 = 0; i3 < ranks.length; i3++) {
        var r3 = ranks[i3];
        if (counts[r3] >= 3 && r3 > target.mainRank) {
          pushMove(groups[r3].slice(0, 3), {
            type: 'triple',
            mainRank: r3,
            length: 3,
            seqLen: 1,
            label: TYPE_NAMES.triple
          });
        }
      }
    } else if (target.type === 'triple_one') {
      for (var i4 = 0; i4 < ranks.length; i4++) {
        var r4 = ranks[i4];
        if (counts[r4] >= 3 && r4 > target.mainRank) {
          var excl4 = {};
          excl4[r4] = true;
          var wing4 = pickSingleWings(groups, counts, excl4, 1, true);
          if (!wing4) wing4 = pickSingleWings(groups, counts, excl4, 1, false);
          if (wing4) {
            pushMove(groups[r4].slice(0, 3).concat(wing4), {
              type: 'triple_one',
              mainRank: r4,
              bodyRanks: [r4],
              length: 4,
              seqLen: 1,
              label: TYPE_NAMES.triple_one
            });
          }
        }
      }
    } else if (target.type === 'triple_pair') {
      for (var i5 = 0; i5 < ranks.length; i5++) {
        var r5 = ranks[i5];
        if (counts[r5] >= 3 && r5 > target.mainRank) {
          var excl5 = {};
          excl5[r5] = true;
          var wing5 = pickPairWings(groups, counts, excl5, 1, true);
          if (!wing5) wing5 = pickPairWings(groups, counts, excl5, 1, false);
          if (wing5) {
            pushMove(groups[r5].slice(0, 3).concat(wing5), {
              type: 'triple_pair',
              mainRank: r5,
              bodyRanks: [r5],
              length: 5,
              seqLen: 1,
              label: TYPE_NAMES.triple_pair
            });
          }
        }
      }
    } else if (
      target.type === 'straight' ||
      target.type === 'double_straight' ||
      target.type === 'airplane'
    ) {
      var needCount =
        target.type === 'straight' ? 1 : target.type === 'double_straight' ? 2 : 3;
      var seqLen = target.seqLen;
      var startMin = target.mainRank - seqLen + 2;
      var startMax = 14 - seqLen + 1;
      for (var st = startMin; st <= startMax; st++) {
        var ok = true;
        var chosen = [];
        var bodyR = [];
        for (var off = 0; off < seqLen; off++) {
          var rk = st + off;
          if ((counts[rk] || 0) < needCount) {
            ok = false;
            break;
          }
          bodyR.push(rk);
          for (var c = 0; c < needCount; c++) {
            chosen.push(groups[rk][c]);
          }
        }
        if (ok) {
          var info = {
            type: target.type,
            mainRank: st + seqLen - 1,
            startRank: st,
            length: seqLen * needCount,
            seqLen: seqLen,
            label: TYPE_NAMES[target.type]
          };
          if (target.type === 'airplane') info.bodyRanks = bodyR;
          pushMove(chosen, info);
        }
      }
    } else if (target.type === 'airplane_single' || target.type === 'airplane_pair') {
      var ak = target.seqLen;
      var aStartMin = target.mainRank - ak + 2;
      var aStartMax = 14 - ak + 1;
      for (var ast = aStartMin; ast <= aStartMax; ast++) {
        var aOk = true;
        var aBody = [];
        var aBodyRanks = [];
        var aExcl = {};
        for (var aoff = 0; aoff < ak; aoff++) {
          var ark = ast + aoff;
          if ((counts[ark] || 0) < 3) {
            aOk = false;
            break;
          }
          aBodyRanks.push(ark);
          aExcl[ark] = true;
          aBody.push(groups[ark][0], groups[ark][1], groups[ark][2]);
        }
        if (!aOk) continue;
        var aWings =
          target.type === 'airplane_single'
            ? pickSingleWings(groups, counts, aExcl, ak, true) ||
              pickSingleWings(groups, counts, aExcl, ak, false)
            : pickPairWings(groups, counts, aExcl, ak, true) ||
              pickPairWings(groups, counts, aExcl, ak, false);
        if (aWings) {
          pushMove(aBody.concat(aWings), {
            type: target.type,
            mainRank: ast + ak - 1,
            startRank: ast,
            bodyRanks: aBodyRanks,
            length: target.length,
            seqLen: ak,
            label: TYPE_NAMES[target.type]
          });
        }
      }
    } else if (target.type === 'four_two_single') {
      for (var i6 = 0; i6 < ranks.length; i6++) {
        var r6 = ranks[i6];
        if (counts[r6] === 4 && r6 > target.mainRank) {
          var excl6 = {};
          excl6[r6] = true;
          var wing6 =
            pickSingleWings(groups, counts, excl6, 2, true) ||
            pickSingleWings(groups, counts, excl6, 2, false);
          if (wing6) {
            pushMove(groups[r6].slice(0, 4).concat(wing6), {
              type: 'four_two_single',
              mainRank: r6,
              bodyRanks: [r6],
              length: 6,
              seqLen: 1,
              label: TYPE_NAMES.four_two_single
            });
          }
        }
      }
    } else if (target.type === 'four_two_pair') {
      for (var i7 = 0; i7 < ranks.length; i7++) {
        var r7 = ranks[i7];
        if (counts[r7] === 4 && r7 > target.mainRank) {
          var excl7 = {};
          excl7[r7] = true;
          var wing7 =
            pickPairWings(groups, counts, excl7, 2, true) ||
            pickPairWings(groups, counts, excl7, 2, false);
          if (wing7) {
            pushMove(groups[r7].slice(0, 4).concat(wing7), {
              type: 'four_two_pair',
              mainRank: r7,
              bodyRanks: [r7],
              length: 8,
              seqLen: 1,
              label: TYPE_NAMES.four_two_pair
            });
          }
        }
      }
    }

    if (includeBombs) {
      var minBomb = target.type === 'bomb' ? target.mainRank : 0;
      var bombMoves = collectBombsAndRocket(groups, counts, minBomb, true);
      for (var bi = 0; bi < bombMoves.length; bi++) {
        bombMoves[bi].breaksBomb = false;
        moves.push(bombMoves[bi]);
      }
    }

    // Sort: non-bomb-breaking regular moves first (prefer exact count match, then lowest mainRank),
    // then bomb-breaking regular moves, then bombs (lowest first), then rocket.
    moves.sort(function (a, b) {
      function tier(m) {
        if (m.hand.type === 'rocket') return 4;
        if (m.hand.type === 'bomb') return 3;
        if (m.breaksBomb) return 2;
        return 0;
      }
      var ta = tier(a);
      var tb = tier(b);
      if (ta !== tb) return ta - tb;
      if (ta === 0) {
        // Prefer exact rank count match (don't split pair for single, don't split triple for pair)
        var exactA = exactMatchScore(a.cards, counts, a.hand);
        var exactB = exactMatchScore(b.cards, counts, b.hand);
        if (exactA !== exactB) return exactA - exactB;
      }
      return a.hand.mainRank - b.hand.mainRank;
    });

    return moves;
  }

  function exactMatchScore(cards, counts, handInfo) {
    if (handInfo.type === 'single') {
      var cnt = counts[handInfo.mainRank] || 1;
      if (cnt === 1) return 0;
      if (cnt === 2) return 1;
      if (cnt === 3) return 2;
      return 3;
    }
    if (handInfo.type === 'pair') {
      var cnt2 = counts[handInfo.mainRank] || 2;
      return cnt2 === 2 ? 0 : 1;
    }
    if (handInfo.type === 'triple' || handInfo.type === 'triple_one' || handInfo.type === 'triple_pair') {
      var cnt3 = counts[handInfo.mainRank] || 3;
      return cnt3 === 3 ? 0 : 1;
    }
    if (handInfo.type === 'straight') {
      var broken = 0;
      for (var i = 0; i < cards.length; i++) {
        if ((counts[cards[i].rank] || 1) > 1) broken++;
      }
      return broken;
    }
    return 0;
  }

  function getHandDisplayName(hand) {
    if (!hand) return '';
    if (hand.type === 'straight') return '顺子';
    if (hand.type === 'double_straight') return '连对';
    if (hand.type === 'airplane') return '飞机';
    if (hand.type === 'airplane_single' || hand.type === 'airplane_pair') return '飞机';
    if (hand.type === 'bomb') return '炸弹';
    if (hand.type === 'rocket') return '王炸';
    return TYPE_NAMES[hand.type] || '';
  }

  var Rules = {
    TYPE_NAMES: TYPE_NAMES,
    getHandInterpretations: getHandInterpretations,
    analyzeHand: analyzeHand,
    handBeats: handBeats,
    matchPlay: matchPlay,
    canBeat: canBeat,
    findBeatingMoves: findBeatingMoves,
    pickSingleWings: pickSingleWings,
    pickPairWings: pickPairWings,
    getHandDisplayName: getHandDisplayName
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Rules;
  }
  root.DDZ = root.DDZ || {};
  root.DDZ.Rules = Rules;
})(typeof window !== 'undefined' ? window : globalThis);
