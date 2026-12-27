(function (root) {
  'use strict';

  var SUITS = ['spade', 'heart', 'club', 'diamond'];
  var SUIT_SYMBOL = {
    spade: '♠',
    heart: '♥',
    club: '♣',
    diamond: '♦',
    joker: '★'
  };

  var RANK_LABELS = {
    3: '3',
    4: '4',
    5: '5',
    6: '6',
    7: '7',
    8: '8',
    9: '9',
    10: '10',
    11: 'J',
    12: 'Q',
    13: 'K',
    14: 'A',
    15: '2',
    16: '小王',
    17: '大王'
  };

  var RANK_SHORT = {
    3: '3',
    4: '4',
    5: '5',
    6: '6',
    7: '7',
    8: '8',
    9: '9',
    10: '10',
    11: 'J',
    12: 'Q',
    13: 'K',
    14: 'A',
    15: '2',
    16: 'SJ',
    17: 'BJ'
  };

  var ALL_RANKS_DESC = [17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3];

  function createDeck() {
    var deck = [];
    var id = 1;
    for (var rank = 3; rank <= 15; rank++) {
      for (var s = 0; s < SUITS.length; s++) {
        var suit = SUITS[s];
        deck.push({
          id: id++,
          rank: rank,
          suit: suit,
          label: RANK_LABELS[rank],
          isRed: suit === 'heart' || suit === 'diamond'
        });
      }
    }
    deck.push({
      id: id++,
      rank: 16,
      suit: 'joker',
      label: '小王',
      isRed: false,
      isJoker: true
    });
    deck.push({
      id: id++,
      rank: 17,
      suit: 'joker',
      label: '大王',
      isRed: true,
      isJoker: true
    });
    return deck;
  }

  function shuffle(cards, rng) {
    var rand = rng || Math.random;
    var arr = cards.slice();
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(rand() * (i + 1));
      var tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function suitOrder(suit) {
    if (suit === 'spade') return 3;
    if (suit === 'heart') return 2;
    if (suit === 'club') return 1;
    if (suit === 'diamond') return 0;
    return 4;
  }

  // Descending by rank (standard Dou Dizhu player hand order: Big Joker -> 3)
  function sortCardsDesc(cards) {
    return cards.slice().sort(function (a, b) {
      if (b.rank !== a.rank) return b.rank - a.rank;
      return suitOrder(b.suit) - suitOrder(a.suit);
    });
  }

  // Ascending by rank (convenient for straight/play displays)
  function sortCardsAsc(cards) {
    return cards.slice().sort(function (a, b) {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return suitOrder(a.suit) - suitOrder(b.suit);
    });
  }

  // Display order for played combos (main ranks first or ascending)
  function sortPlayedCards(cards, handInfo) {
    if (!handInfo) return sortCardsDesc(cards);
    var counts = countByRank(cards);
    if (
      handInfo.type === 'triple_one' ||
      handInfo.type === 'triple_pair' ||
      handInfo.type === 'four_two_single' ||
      handInfo.type === 'four_two_pair' ||
      handInfo.type === 'airplane_single' ||
      handInfo.type === 'airplane_pair'
    ) {
      var bodySet = {};
      if (handInfo.bodyRanks) {
        for (var i = 0; i < handInfo.bodyRanks.length; i++) {
          bodySet[handInfo.bodyRanks[i]] = true;
        }
      } else {
        bodySet[handInfo.mainRank] = true;
      }
      var body = [];
      var wings = [];
      for (var j = 0; j < cards.length; j++) {
        if (bodySet[cards[j].rank]) {
          body.push(cards[j]);
        } else {
          wings.push(cards[j]);
        }
      }
      body.sort(function (a, b) {
        if (a.rank !== b.rank) return a.rank - b.rank;
        return suitOrder(b.suit) - suitOrder(a.suit);
      });
      wings.sort(function (a, b) {
        var ca = counts[a.rank] || 0;
        var cb = counts[b.rank] || 0;
        if (cb !== ca) return cb - ca;
        if (a.rank !== b.rank) return a.rank - b.rank;
        return suitOrder(b.suit) - suitOrder(a.suit);
      });
      return body.concat(wings);
    }
    if (
      handInfo.type === 'straight' ||
      handInfo.type === 'double_straight' ||
      handInfo.type === 'airplane'
    ) {
      return sortCardsAsc(cards);
    }
    return sortCardsDesc(cards);
  }

  function countByRank(cards) {
    var counts = {};
    for (var i = 0; i < cards.length; i++) {
      var r = cards[i].rank;
      counts[r] = (counts[r] || 0) + 1;
    }
    return counts;
  }

  function groupByRank(cards) {
    var groups = {};
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i];
      if (!groups[c.rank]) groups[c.rank] = [];
      groups[c.rank].push(c);
    }
    return groups;
  }

  function removeCards(hand, toRemove) {
    var removeIds = {};
    for (var i = 0; i < toRemove.length; i++) {
      removeIds[toRemove[i].id] = true;
    }
    var out = [];
    for (var j = 0; j < hand.length; j++) {
      if (!removeIds[hand[j].id]) out.push(hand[j]);
    }
    return out;
  }

  function rankLabel(rank) {
    return RANK_LABELS[rank] || String(rank);
  }

  function formatCards(cards) {
    return cards
      .map(function (c) {
        if (c.isJoker) return c.label;
        return SUIT_SYMBOL[c.suit] + c.label;
      })
      .join(' ');
  }

  var Cards = {
    SUITS: SUITS,
    SUIT_SYMBOL: SUIT_SYMBOL,
    RANK_LABELS: RANK_LABELS,
    RANK_SHORT: RANK_SHORT,
    ALL_RANKS_DESC: ALL_RANKS_DESC,
    createDeck: createDeck,
    shuffle: shuffle,
    sortCardsDesc: sortCardsDesc,
    sortCardsAsc: sortCardsAsc,
    sortPlayedCards: sortPlayedCards,
    countByRank: countByRank,
    groupByRank: groupByRank,
    removeCards: removeCards,
    rankLabel: rankLabel,
    formatCards: formatCards
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Cards;
  }
  root.DDZ = root.DDZ || {};
  root.DDZ.Cards = Cards;
})(typeof window !== 'undefined' ? window : globalThis);
