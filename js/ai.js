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

  function cloneCounts(counts) {
    var out = {};
    var keys = Object.keys(counts);
    for (var i = 0; i < keys.length; i++) {
      out[keys[i]] = counts[keys[i]];
    }
    return out;
  }

  function makeCombo(type, ranks, mainRank, extra) {
    var c = {
      type: type,
      ranks: ranks,
      mainRank: mainRank,
      length: ranks.length
    };
    if (extra) {
      var ks = Object.keys(extra);
      for (var i = 0; i < ks.length; i++) c[ks[i]] = extra[ks[i]];
    }
    return c;
  }

  // Pull longest/best sequences from `counts` given a strategy
  function decomposeStrategy(handCounts, mode) {
    var counts = cloneCounts(handCounts);
    var combos = [];

    // 1. Extract rocket & bombs first to avoid breaking them
    if (counts[16] === 1 && counts[17] === 1) {
      combos.push(makeCombo('rocket', [16, 17], 17));
      counts[16] = 0;
      counts[17] = 0;
    }
    for (var br = 3; br <= 15; br++) {
      if (counts[br] === 4) {
        combos.push(makeCombo('bomb', [br, br, br, br], br));
        counts[br] = 0;
      }
    }

    function pullAirplanes() {
      var changed = true;
      while (changed) {
        changed = false;
        var start = 3;
        while (start <= 13) {
          if ((counts[start] || 0) >= 3) {
            var end = start;
            while (end + 1 <= 14 && (counts[end + 1] || 0) >= 3) {
              end++;
            }
            if (end - start + 1 >= 2) {
              var body = [];
              var rs = [];
              for (var r = start; r <= end; r++) {
                counts[r] -= 3;
                body.push(r);
                rs.push(r, r, r);
              }
              combos.push(
                makeCombo('airplane', rs, end, {
                  bodyRanks: body,
                  seqLen: body.length
                })
              );
              changed = true;
              break;
            }
            start = end + 1;
          } else {
            start++;
          }
        }
      }
    }

    function pullDoubleStraights() {
      var changed = true;
      while (changed) {
        changed = false;
        var start = 3;
        while (start <= 12) {
          if ((counts[start] || 0) >= 2) {
            var end = start;
            while (end + 1 <= 14 && (counts[end + 1] || 0) >= 2) {
              end++;
            }
            if (end - start + 1 >= 3) {
              // Avoid eating triples unless mode === 'greedy_seq'
              var s = start;
              var e = end;
              if (mode === 'triples_first') {
                while (s <= e && (counts[s] || 0) >= 3) s++;
                while (e >= s && (counts[e] || 0) >= 3) e--;
              }
              if (e - s + 1 >= 3) {
                var rs = [];
                for (var r = s; r <= e; r++) {
                  counts[r] -= 2;
                  rs.push(r, r);
                }
                combos.push(
                  makeCombo('double_straight', rs, e, {
                    startRank: s,
                    seqLen: e - s + 1
                  })
                );
                changed = true;
                break;
              }
            }
            start = end + 1;
          } else {
            start++;
          }
        }
      }
    }

    function pullStraights() {
      // Pull minimal 5-card straights first, then extend any straight using leftover singles
      var straights = [];
      var changed = true;
      while (changed) {
        changed = false;
        var r = 3;
        while (r <= 10) {
          var ok = true;
          for (var k = 0; k < 5; k++) {
            if ((counts[r + k] || 0) < 1) {
              ok = false;
              break;
            }
          }
          if (ok) {
            if (mode === 'conservative') {
              // Skip if doing so breaks 2+ triples or 3+ pairs
              var cost = 0;
              for (var kk = 0; kk < 5; kk++) {
                var c = counts[r + kk];
                if (c >= 3) cost += 2;
                else if (c === 2) cost += 1;
              }
              if (cost >= 4) {
                r++;
                continue;
              }
            }
            var rs = [];
            for (var x = 0; x < 5; x++) {
              counts[r + x] -= 1;
              rs.push(r + x);
            }
            straights.push({ start: r, end: r + 4, ranks: rs });
            changed = true;
            break;
          }
          r++;
        }
      }

      // Merge adjacent straights
      straights.sort(function (a, b) {
        return a.start - b.start;
      });
      for (var i = 0; i < straights.length; i++) {
        for (var j = i + 1; j < straights.length; j++) {
          if (straights[i].end + 1 === straights[j].start) {
            straights[i].end = straights[j].end;
            straights[i].ranks = straights[i].ranks.concat(straights[j].ranks);
            straights.splice(j, 1);
            j--;
          }
        }
      }

      // Extend straights with remaining single cards (avoid breaking pairs/triples unless single)
      for (var si = 0; si < straights.length; si++) {
        var st = straights[si];
        while (st.end + 1 <= 14 && (counts[st.end + 1] || 0) === 1) {
          st.end++;
          counts[st.end] -= 1;
          st.ranks.push(st.end);
        }
        while (st.start - 1 >= 3 && (counts[st.start - 1] || 0) === 1) {
          st.start--;
          counts[st.start] -= 1;
          st.ranks.unshift(st.start);
        }
        combos.push(
          makeCombo('straight', st.ranks, st.end, {
            startRank: st.start,
            seqLen: st.ranks.length
          })
        );
      }
    }

    function pullTriplesPairsSingles() {
      for (var r = 3; r <= 17; r++) {
        if ((counts[r] || 0) === 3) {
          combos.push(makeCombo('triple', [r, r, r], r));
          counts[r] = 0;
        }
      }
      for (var r2 = 3; r2 <= 17; r2++) {
        if ((counts[r2] || 0) === 2) {
          combos.push(makeCombo('pair', [r2, r2], r2));
          counts[r2] = 0;
        }
      }
      for (var r3 = 3; r3 <= 17; r3++) {
        if ((counts[r3] || 0) === 1) {
          combos.push(makeCombo('single', [r3], r3));
          counts[r3] = 0;
        }
      }
    }

    pullAirplanes();
    if (mode === 'triples_first') {
      // Pull isolated triples first so straights don't ruin them
      for (var tr = 3; tr <= 15; tr++) {
        if ((counts[tr] || 0) === 3) {
          combos.push(makeCombo('triple', [tr, tr, tr], tr));
          counts[tr] = 0;
        }
      }
      pullDoubleStraights();
      pullStraights();
    } else if (mode === 'seq_first') {
      pullStraights();
      pullDoubleStraights();
    } else {
      pullDoubleStraights();
      pullStraights();
    }
    pullTriplesPairsSingles();

    return evaluateDecomposition(combos);
  }

  function evaluateDecomposition(combos) {
    var singles = 0;
    var pairs = 0;
    var tripleSlots = 0;
    var bombs = 0;
    var highControl = 0;
    var weakPenalty = 0;

    for (var i = 0; i < combos.length; i++) {
      var c = combos[i];
      if (c.type === 'rocket') {
        bombs++;
        highControl += 2.2;
      } else if (c.type === 'bomb') {
        bombs++;
        highControl += 1.6 + (c.mainRank >= 12 ? 0.4 : 0);
      } else if (c.type === 'single') {
        singles++;
        if (c.mainRank === 17) highControl += 1.3;
        else if (c.mainRank === 16) highControl += 1.0;
        else if (c.mainRank === 15) highControl += 0.7;
        else if (c.mainRank === 14) highControl += 0.35;
        else if (c.mainRank <= 10) weakPenalty += (11 - c.mainRank) * 0.08;
      } else if (c.type === 'pair') {
        pairs++;
        if (c.mainRank === 15) highControl += 1.0;
        else if (c.mainRank === 14) highControl += 0.5;
        else if (c.mainRank <= 8) weakPenalty += (9 - c.mainRank) * 0.05;
      } else if (c.type === 'triple') {
        tripleSlots += 1;
        if (c.mainRank >= 14) highControl += 0.6;
      } else if (c.type === 'airplane') {
        tripleSlots += c.seqLen;
      } else if (c.type === 'straight' || c.type === 'double_straight') {
        if (c.mainRank >= 13) highControl += 0.25;
      }
    }

    // Virtual kickers: triples & airplanes absorb low singles/pairs cleanly
    var absorbed = Math.min(tripleSlots, singles);
    var remainingSlots = tripleSlots - absorbed;
    var absorbedPairs = Math.min(remainingSlots, pairs);
    var effectiveTurns = Math.max(1, combos.length - absorbed - absorbedPairs);

    // Lower score = better hand decomposition
    var score =
      effectiveTurns * 10 +
      Math.max(0, singles - tripleSlots) * 1.4 +
      weakPenalty * 4 -
      highControl * 1.5 -
      bombs * 2.5;

    return {
      combos: combos,
      effectiveTurns: effectiveTurns,
      rawTurns: combos.length,
      bombs: bombs,
      highControl: highControl,
      singles: singles,
      pairs: pairs,
      tripleSlots: tripleSlots,
      score: score
    };
  }

  function decomposeHand(handCards) {
    var counts = Cards.countByRank(handCards);
    var modes = ['default', 'triples_first', 'seq_first', 'conservative'];
    var best = null;
    for (var i = 0; i < modes.length; i++) {
      var res = decomposeStrategy(counts, modes[i]);
      if (!best || res.score < best.score) {
        best = res;
      }
    }
    return best;
  }

  // Convert a combo's rank array into actual card objects from `handCards`
  function materializeRanks(handCards, ranks) {
    var groups = Cards.groupByRank(handCards);
    var usedIdx = {};
    var out = [];
    for (var i = 0; i < ranks.length; i++) {
      var r = ranks[i];
      var idx = usedIdx[r] || 0;
      if (groups[r] && groups[r][idx]) {
        out.push(groups[r][idx]);
        usedIdx[r] = idx + 1;
      }
    }
    return out;
  }

  function evaluateHandStrength(handCards) {
    var counts = Cards.countByRank(handCards);
    var decomp = decomposeHand(handCards);
    var power = 0;

    if (counts[17] === 1) power += 3.8;
    if (counts[16] === 1) power += 2.8;
    if (counts[16] === 1 && counts[17] === 1) power += 2.4;

    power += (counts[15] || 0) * 1.85;
    power += (counts[14] || 0) * 0.7;

    for (var r = 3; r <= 15; r++) {
      if (counts[r] === 4) {
        power += 4.5 + (r >= 13 ? 0.8 : 0);
      }
    }

    // Bonus for compact hands (fewer effective turns)
    if (decomp.effectiveTurns <= 5) power += 2.2;
    else if (decomp.effectiveTurns <= 7) power += 1.0;
    else if (decomp.effectiveTurns >= 11) power -= 1.6;
    else if (decomp.effectiveTurns >= 9) power -= 0.8;

    return power;
  }

  function decideBid(handCards, currentHighestBid) {
    var power = evaluateHandStrength(handCards);
    // Tiny organic variance so AI doesn't bid robotically on borderline hands
    var jitter = (Math.random() - 0.5) * 0.6;
    var score = power + jitter;
    var targetBid = 0;
    if (score >= 10.6) targetBid = 3;
    else if (score >= 8.2) targetBid = 2;
    else if (score >= 6.1) targetBid = 1;

    if (targetBid <= currentHighestBid) return 0;
    return targetBid;
  }

  // Pick best kicker cards for a triple or airplane when leading
  function attachKickersToCombo(combo, handCards, decomp, avoidHigh) {
    var bodyCards = materializeRanks(handCards, combo.ranks);
    var remaining = Cards.removeCards(handCards, bodyCards);
    var remDecomp = decomposeHand(remaining);
    var maxKickerRank = avoidHigh ? 14 : 17;

    if (combo.type === 'triple') {
      // Find lowest non-bomb single or pair from remDecomp
      var singleCandidates = remDecomp.combos
        .filter(function (c) {
          return c.type === 'single' && c.mainRank <= maxKickerRank;
        })
        .sort(function (a, b) {
          return a.mainRank - b.mainRank;
        });
      var pairCandidates = remDecomp.combos
        .filter(function (c) {
          return c.type === 'pair' && c.mainRank <= (avoidHigh ? 13 : 15);
        })
        .sort(function (a, b) {
          return a.mainRank - b.mainRank;
        });

      // Prefer pair kicker if it leaves fewer turns or single isn't weak
      if (
        singleCandidates.length > 0 &&
        (pairCandidates.length === 0 || singleCandidates[0].mainRank <= pairCandidates[0].mainRank + 1)
      ) {
        var sc = materializeRanks(remaining, singleCandidates[0].ranks);
        return {
          cards: bodyCards.concat(sc),
          hand: Rules.analyzeHand(bodyCards.concat(sc))
        };
      }
      if (pairCandidates.length > 0) {
        var pc = materializeRanks(remaining, pairCandidates[0].ranks);
        return {
          cards: bodyCards.concat(pc),
          hand: Rules.analyzeHand(bodyCards.concat(pc))
        };
      }
      return {
        cards: bodyCards,
        hand: Rules.analyzeHand(bodyCards)
      };
    }

    if (combo.type === 'airplane') {
      var k = combo.seqLen;
      var sList = remDecomp.combos
        .filter(function (c) {
          return c.type === 'single' && c.mainRank <= maxKickerRank;
        })
        .sort(function (a, b) {
          return a.mainRank - b.mainRank;
        });
      var pList = remDecomp.combos
        .filter(function (c) {
          return c.type === 'pair' && c.mainRank <= (avoidHigh ? 13 : 15);
        })
        .sort(function (a, b) {
          return a.mainRank - b.mainRank;
        });

      if (sList.length >= k) {
        var sRanks = [];
        for (var i = 0; i < k; i++) sRanks.push(sList[i].ranks[0]);
        var sCards = materializeRanks(remaining, sRanks);
        var fullS = bodyCards.concat(sCards);
        var handS = Rules.analyzeHand(fullS);
        if (handS && handS.type === 'airplane_single') {
          return { cards: fullS, hand: handS };
        }
      }
      if (pList.length >= k) {
        var pRanks = [];
        for (var j = 0; j < k; j++) pRanks.push(pList[j].ranks[0], pList[j].ranks[1]);
        var pCards = materializeRanks(remaining, pRanks);
        var fullP = bodyCards.concat(pCards);
        var handP = Rules.analyzeHand(fullP);
        if (handP && handP.type === 'airplane_pair') {
          return { cards: fullP, hand: handP };
        }
      }
      return {
        cards: bodyCards,
        hand: Rules.analyzeHand(bodyCards)
      };
    }

    return {
      cards: bodyCards,
      hand: Rules.analyzeHand(bodyCards)
    };
  }

  function pickLeadMove(handCards, ctx) {
    // 1. If entire hand is one legal play, play it immediately to win!
    var wholeHand = Rules.analyzeHand(handCards);
    if (wholeHand) {
      return { cards: handCards.slice(), hand: wholeHand };
    }

    var decomp = decomposeHand(handCards);
    var myRole = ctx.role;
    var enemyMinCount = ctx.enemyMinCount;
    var allyCount = ctx.allyCount;

    // 2. Endgame 2-turn finisher: if we have a bomb/rocket and the rest is 1 legal hand, fire bomb/rocket!
    if (decomp.combos.length === 2) {
      for (var ei = 0; ei < 2; ei++) {
        var ec = decomp.combos[ei];
        var other = decomp.combos[1 - ei];
        if (ec.type === 'bomb' || ec.type === 'rocket') {
          var otherCards = materializeRanks(handCards, other.ranks);
          if (Rules.analyzeHand(otherCards)) {
            var bombCards = materializeRanks(handCards, ec.ranks);
            return { cards: bombCards, hand: Rules.analyzeHand(bombCards) };
          }
        }
      }
    }

    // 3. Farmer cooperation: if teammate has exactly 1 card left, feed smallest single!
    if (myRole === 'farmer' && allyCount === 1 && !ctx.nextIsEnemy) {
      var asc = Cards.sortCardsAsc(handCards);
      return { cards: [asc[0]], hand: Rules.analyzeHand([asc[0]]) };
    }

    var avoidSingleLow = enemyMinCount === 1;
    var avoidPairLow = enemyMinCount === 2;

    // Separate non-bomb combos
    var regulars = decomp.combos.filter(function (c) {
      return c.type !== 'bomb' && c.type !== 'rocket';
    });

    if (regulars.length === 0) {
      // Only bombs/rocket left
      var firstBomb = decomp.combos.sort(function (a, b) {
        if (a.type === 'rocket') return 1;
        if (b.type === 'rocket') return -1;
        return a.mainRank - b.mainRank;
      })[0];
      var bc = materializeRanks(handCards, firstBomb.ranks);
      return { cards: bc, hand: Rules.analyzeHand(bc) };
    }

    // Priority order for shedding weak hands cleanly
    var typeWeight = {
      airplane: 1,
      double_straight: 2,
      straight: 3,
      triple: 4,
      pair: 5,
      single: 6
    };

    regulars.sort(function (a, b) {
      // If enemy has 1 card, push singles to the very end (prefer pairs/straights/triples)
      var wa = typeWeight[a.type] || 10;
      var wb = typeWeight[b.type] || 10;
      if (avoidSingleLow) {
        if (a.type === 'single') wa = 20;
        if (b.type === 'single') wb = 20;
      }
      if (avoidPairLow) {
        if (a.type === 'pair') wa = 15;
        if (b.type === 'pair') wb = 15;
      }
      if (wa !== wb) return wa - wb;
      // Within same category, lead lowest rank (except if avoiding small single against 1-card enemy, lead highest single!)
      if (avoidSingleLow && a.type === 'single') return b.mainRank - a.mainRank;
      return a.mainRank - b.mainRank;
    });

    // If we have a low single (<= 10) AND a low pair (<= 9) and no urgent enemy threat,
    // prefer getting rid of weak multi-card combos first, otherwise lowest single/pair
    var picked = regulars[0];
    if (
      !avoidSingleLow &&
      (picked.type === 'pair' || picked.type === 'single') &&
      regulars.length >= 2
    ) {
      // Check if lowest single is strictly weaker than lowest pair and we aren't leaving a high orphan
      var lowS = regulars.find(function (c) {
        return c.type === 'single' && c.mainRank <= 10;
      });
      var lowP = regulars.find(function (c) {
        return c.type === 'pair' && c.mainRank <= 10;
      });
      if (lowS && lowP && lowS.mainRank < lowP.mainRank - 1) {
        picked = lowS;
      } else if (lowP && lowS && lowP.mainRank < lowS.mainRank) {
        picked = lowP;
      }
    }

    // If near endgame (2 combos) and we have a high control single/pair, play high first to keep lead!
    if (regulars.length === 2) {
      var sortedByHigh = regulars.slice().sort(function (a, b) {
        return b.mainRank - a.mainRank;
      });
      if (sortedByHigh[0].mainRank >= 15) {
        picked = sortedByHigh[0];
      }
    }

    if (picked.type === 'triple' || picked.type === 'airplane') {
      return attachKickersToCombo(picked, handCards, decomp, enemyMinCount > 2);
    }

    var cards = materializeRanks(handCards, picked.ranks);
    return { cards: cards, hand: Rules.analyzeHand(cards) };
  }

  function evaluateAfterPlayScore(handCards, playCards, curDecomp) {
    var rem = Cards.removeCards(handCards, playCards);
    if (rem.length === 0) return -9999;
    var nextDecomp = decomposeHand(rem);
    var delta = nextDecomp.score - curDecomp.score;
    return delta;
  }

  function pickFollowMove(handCards, targetHand, ctx) {
    var moves = Rules.findBeatingMoves(handCards, targetHand, { includeBombs: true });
    if (moves.length === 0) return null;

    // 1. Immediate win check! Always play if a move empties our hand!
    for (var wi = 0; wi < moves.length; wi++) {
      if (moves[wi].cards.length === handCards.length) {
        return moves[wi];
      }
    }

    var isAllyPlay = ctx.lastPlayIsAlly;
    var enemyMinCount = ctx.enemyMinCount;
    var isUrgent = enemyMinCount <= 2;
    var nextIsEnemy = ctx.nextIsEnemy;
    var lastPlayerCount = ctx.lastPlayerCount;
    var curDecomp = decomposeHand(handCards);

    // 2. Teammate cooperation (Farmer -> Farmer)
    if (isAllyPlay) {
      // Never bomb a teammate!
      // Only take over if we can finish in 2 turns (win next move) OR need to block landlord ("顶牌")
      var nonBomb = moves.filter(function (m) {
        return m.hand.type !== 'bomb' && m.hand.type !== 'rocket' && !m.breaksBomb;
      });
      if (nonBomb.length === 0) return null;

      // If teammate is almost out (<= 2 cards), let them run!
      if (lastPlayerCount <= 2) return null;

      // If teammate played something big (>= Q single, >= 10 pair, or any multi-card combo), pass!
      if (targetHand.type === 'single' && targetHand.mainRank >= 12) return null;
      if (targetHand.type === 'pair' && targetHand.mainRank >= 10) return null;
      if (
        targetHand.type !== 'single' &&
        targetHand.type !== 'pair'
      ) {
        return null;
      }

      // Check if we can cleanly finish quickly after taking over
      var scoredAlly = nonBomb
        .map(function (m) {
          return {
            move: m,
            delta: evaluateAfterPlayScore(handCards, m.cards, curDecomp)
          };
        })
        .sort(function (a, b) {
          return a.delta - b.delta;
        });

      var bestAlly = scoredAlly[0];
      // Block tactic (顶牌): sitting right before landlord, teammate led low single (<= 9)
      if (
        nextIsEnemy &&
        targetHand.type === 'single' &&
        targetHand.mainRank <= 9 &&
        bestAlly.move.hand.mainRank >= 12 &&
        bestAlly.move.hand.mainRank <= 14 &&
        bestAlly.delta <= 2.5
      ) {
        return bestAlly.move;
      }
      // Take over only if it reduces turns cleanly (delta <= -8)
      if (bestAlly.delta <= -8) {
        return bestAlly.move;
      }
      return null;
    }

    // 3. Playing against an enemy
    var regularSafe = moves.filter(function (m) {
      return m.hand.type !== 'bomb' && m.hand.type !== 'rocket' && !m.breaksBomb;
    });
    var regularBreak = moves.filter(function (m) {
      return m.hand.type !== 'bomb' && m.hand.type !== 'rocket' && m.breaksBomb;
    });
    var bombs = moves.filter(function (m) {
      return m.hand.type === 'bomb' || m.hand.type === 'rocket';
    });

    // Score regular moves by how little they damage our hand structure
    function scoreMove(m) {
      var delta = evaluateAfterPlayScore(handCards, m.cards, curDecomp);
      // Slight bias toward smaller rank when deltas are similar
      var rankBias = m.hand.mainRank * 0.12;
      // Avoid wasting 2 or Jokers early unless enemy is urgent or low-count
      var wastePenalty = 0;
      if (!isUrgent && lastPlayerCount > 4) {
        if (m.hand.type === 'single' && m.hand.mainRank === 17 && targetHand.mainRank < 15) {
          wastePenalty += 6;
        }
        if (m.hand.type === 'single' && m.hand.mainRank === 16 && targetHand.mainRank < 14) {
          wastePenalty += 4;
        }
        if (m.hand.type === 'pair' && m.hand.mainRank === 15 && targetHand.mainRank < 11) {
          wastePenalty += 4;
        }
      }
      return delta + rankBias + wastePenalty;
    }

    if (regularSafe.length > 0) {
      regularSafe.sort(function (a, b) {
        return scoreMove(a) - scoreMove(b);
      });
      var chosen = regularSafe[0];
      var chosenScore = scoreMove(chosen);

      // If enemy is urgently about to win (<= 2 cards) and it's a single/pair, prefer HIGHER blocker!
      if (
        enemyMinCount === 1 &&
        targetHand.type === 'single' &&
        lastPlayerCount === 1
      ) {
        regularSafe.sort(function (a, b) {
          return b.hand.mainRank - a.hand.mainRank;
        });
        return regularSafe[0];
      }

      // If move wrecks hand structure badly and enemy still has plenty of cards, consider passing
      if (!isUrgent && lastPlayerCount > 5 && chosenScore > 9.5) {
        return null;
      }
      return chosen;
    }

    // Only bomb-breaking regular moves exist
    if (regularBreak.length > 0 && isUrgent) {
      regularBreak.sort(function (a, b) {
        return a.hand.mainRank - b.hand.mainRank;
      });
      return regularBreak[0];
    }

    // Bombs / Rocket logic
    if (bombs.length > 0) {
      bombs.sort(function (a, b) {
        if (a.hand.type === 'rocket') return 1;
        if (b.hand.type === 'rocket') return -1;
        return a.hand.mainRank - b.hand.mainRank;
      });
      var lowestBomb = bombs[0];
      var remAfterBomb = Cards.removeCards(handCards, lowestBomb.cards);
      var remDecomp = decomposeHand(remAfterBomb);

      // Always bomb to win in 2 turns (rest is 1 play!)
      if (remDecomp.combos.length <= 1) {
        return lowestBomb;
      }
      // Bomb if enemy is about to win (<= 2 cards) or played a huge combo/bomb while low
      if (lastPlayerCount <= 2) {
        return lowestBomb;
      }
      if (lastPlayerCount <= 4 && (targetHand.type === 'bomb' || targetHand.length >= 5)) {
        return lowestBomb;
      }
      if (lastPlayerCount <= 5 && targetHand.type === 'pair' && targetHand.mainRank >= 14 && remDecomp.effectiveTurns <= 3) {
        return lowestBomb;
      }
    }

    return null;
  }

  function decidePlay(handCards, targetHand, ctx) {
    if (!targetHand) {
      return pickLeadMove(handCards, ctx);
    }
    return pickFollowMove(handCards, targetHand, ctx);
  }

  // Smart hints for human player: cycles through valid moves; when leading, suggests AI's best lead first!
  function getHints(handCards, targetHand) {
    if (!targetHand) {
      var lead = pickLeadMove(handCards, {
        role: 'landlord',
        enemyMinCount: 10,
        allyCount: 10,
        nextIsEnemy: true
      });
      var hints = lead ? [lead] : [];
      // Add lowest single/pair alternatives for cycling convenience
      var asc = Cards.sortCardsAsc(handCards);
      if (asc.length > 0) {
        hints.push({ cards: [asc[0]], hand: Rules.analyzeHand([asc[0]]) });
      }
      return hints;
    }
    return Rules.findBeatingMoves(handCards, targetHand, { includeBombs: true });
  }

  var AI = {
    decomposeHand: decomposeHand,
    evaluateHandStrength: evaluateHandStrength,
    decideBid: decideBid,
    decidePlay: decidePlay,
    getHints: getHints
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AI;
  }
  root.DDZ = root.DDZ || {};
  root.DDZ.AI = AI;
})(typeof window !== 'undefined' ? window : globalThis);
