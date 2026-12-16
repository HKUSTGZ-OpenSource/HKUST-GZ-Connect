'use strict';

const crypto = require('node:crypto');
const {
  BOARD_IDS,
  CARD_BOARD_SCHEMA_VERSION,
  MAX_CARD_BOARD_DECKS,
  MAX_CARD_BOARD_PLACEMENTS,
  SYSTEM_WIDGET_IDS,
  boardUnits,
  cardBoardSupportsCard,
  cardRefIdentity,
  exactKeys,
  isCardRefId,
  validDeckFields,
  validPlacementFields,
  validateCardBoardLayoutDocument,
  validateCardRef,
} = require('../schema/card-board-contract');

const CONNECT_WIDGET_SET = new Set(SYSTEM_WIDGET_IDS.filter((id) => id !== 'ungrouped-favorites'));

function normalizedIds(value, kind) {
  if (!Array.isArray(value)) throw new TypeError(`card board ${kind} authority is invalid`);
  const ids = new Set();
  for (const candidate of value) {
    if (!isCardRefId(candidate)) throw new TypeError(`card board ${kind} authority is invalid`);
    ids.add(candidate);
  }
  return Object.freeze([...ids]);
}

function normalizeCardBoardAuthority(input) {
  const value = exactKeys(input, [
    'officialCategoryIds', 'userCollectionIds', 'includeUngroupedFavorites', 'connectWidgetIds',
  ], 'card board authority');
  if (typeof value.includeUngroupedFavorites !== 'boolean') {
    throw new TypeError('card board ungrouped authority is invalid');
  }
  const officialCategoryIds = normalizedIds(value.officialCategoryIds, 'official category');
  const userCollectionIds = normalizedIds(value.userCollectionIds, 'user collection');
  const connectWidgetIds = normalizedIds(value.connectWidgetIds, 'connect widget');
  if (connectWidgetIds.some((id) => !CONNECT_WIDGET_SET.has(id))) {
    throw new TypeError('card board connect widget authority is invalid');
  }
  return Object.freeze({
    officialCategoryIds,
    userCollectionIds,
    includeUngroupedFavorites: value.includeUngroupedFavorites,
    connectWidgetIds,
  });
}

function indexCardBoardAuthority(authority) {
  const defaults = new Map();
  function add(boardId, kind, id, order, size = 'small') {
    const card = Object.freeze({ kind, id });
    defaults.set(cardRefIdentity(card), { boardId, card, order, size });
  }
  authority.officialCategoryIds.forEach((id, order) =>
    add('browser-catalog', 'official-category', id, order));
  authority.userCollectionIds.forEach((id, order) =>
    add('browser-personal', 'user-collection', id, order));
  if (authority.includeUngroupedFavorites) {
    add('browser-personal', 'system-widget', 'ungrouped-favorites', authority.userCollectionIds.length);
  }
  authority.connectWidgetIds.forEach((id, order) =>
    add('connect', 'system-widget', id, order, id === 'connection-metrics' ? 'medium' : 'large'));
  return { defaults, resolveCardRef: (card) => defaults.has(cardRefIdentity(card)) };
}

function entropyId(prefix, randomBytes, occupied) {
  for (let attempt = 0; attempt < 32; attempt += 1) {
    let entropy = randomBytes(12);
    if (!Buffer.isBuffer(entropy) || entropy.length !== 12) {
      entropy?.fill?.(0);
      throw new Error('card board entropy is invalid');
    }
    let candidate;
    try { candidate = `${prefix}_${entropy.toString('hex')}`; }
    finally { entropy.fill(0); entropy = null; }
    if (!occupied.has(candidate)) {
      occupied.add(candidate);
      return candidate;
    }
  }
  throw new Error(`card board ${prefix} identity is unavailable`);
}

function createDefaultCardBoardLayout(authorityInput, {
  randomBytes = crypto.randomBytes,
  revision = 0,
} = {}) {
  if (typeof randomBytes !== 'function' || !Number.isSafeInteger(revision) || revision < 0) {
    throw new TypeError('card board default dependencies are invalid');
  }
  return reconcileCardBoardLayout({
    schemaVersion: CARD_BOARD_SCHEMA_VERSION, revision, placements: [], decks: [],
  }, authorityInput, { randomBytes });
}

function candidatePlacement(value, resolveCardRef) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !validPlacementFields(value) ||
      !Number.isSafeInteger(value.order) || value.order < 0) return null;
  let card;
  try { card = validateCardRef(value.card); } catch { return null; }
  if (!cardBoardSupportsCard(value.boardId, card) || !resolveCardRef(card)) return null;
  return {
    placementId: value.placementId,
    boardId: value.boardId,
    card,
    deckId: value.hidden ? null : value.deckId,
    order: value.order,
    size: value.size,
    hidden: value.hidden,
  };
}

function candidateDeck(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !validDeckFields(value) ||
      !Number.isSafeInteger(value.order) || value.order < 0) return null;
  return {
    deckId: value.deckId,
    boardId: value.boardId,
    placementIds: [...value.placementIds],
    activePlacementId: value.activePlacementId,
    order: value.order,
  };
}

function reconcileDecks(placements, candidates) {
  const placementById = new Map(placements.map((placement) => [placement.placementId, placement]));
  const claimed = new Set();
  const decks = [];
  for (const candidate of candidates.sort((left, right) => left.order - right.order)) {
    const placementIds = candidate.placementIds.filter((id) => {
      const placement = placementById.get(id);
      return placement && placement.boardId === candidate.boardId && !placement.hidden && !claimed.has(id);
    });
    if (placementIds.length < 2) continue;
    const deck = {
      ...candidate,
      placementIds,
      activePlacementId: placementIds.includes(candidate.activePlacementId)
        ? candidate.activePlacementId : placementIds[0],
    };
    placementIds.forEach((id, index) => {
      claimed.add(id);
      const placement = placementById.get(id);
      placement.deckId = deck.deckId;
      placement.order = index;
    });
    decks.push(deck);
  }
  for (const placement of placements) {
    if (!claimed.has(placement.placementId)) placement.deckId = null;
  }
  return decks;
}

function reconcileCardBoardLayout(input, authorityInput, { randomBytes = crypto.randomBytes } = {}) {
  if (typeof randomBytes !== 'function') throw new TypeError('card board reconciliation dependencies are invalid');
  const authority = normalizeCardBoardAuthority(authorityInput);
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      input.schemaVersion !== CARD_BOARD_SCHEMA_VERSION ||
      !Number.isSafeInteger(input.revision) || input.revision < 0 ||
      !Array.isArray(input.placements) || input.placements.length > MAX_CARD_BOARD_PLACEMENTS ||
      !Array.isArray(input.decks) || input.decks.length > MAX_CARD_BOARD_DECKS) {
    throw new TypeError('card board layout document is unsupported');
  }
  const { defaults, resolveCardRef } = indexCardBoardAuthority(authority);
  const placementIds = new Set();
  const boardCards = new Set();
  const placements = [];
  for (const value of input.placements) {
    const placement = candidatePlacement(value, resolveCardRef);
    if (!placement || placementIds.has(placement.placementId)) continue;
    const boardCard = `${placement.boardId}\0${cardRefIdentity(placement.card)}`;
    if (boardCards.has(boardCard)) continue;
    placementIds.add(placement.placementId);
    boardCards.add(boardCard);
    placements.push(placement);
  }
  const candidates = new Map();
  for (const value of input.decks) {
    const deck = candidateDeck(value);
    if (deck && !candidates.has(deck.deckId)) candidates.set(deck.deckId, deck);
  }
  const decks = reconcileDecks(placements, [...candidates.values()]);
  const nextOrder = new Map();
  for (const boardId of BOARD_IDS) {
    const units = boardUnits({ placements, decks }, boardId);
    units.forEach((unit, order) => { unit.order = order; });
    nextOrder.set(boardId, units.length);
  }
  // Persist decks in their repaired order, even when they belong to different boards.
  decks.sort((left, right) => left.order - right.order);
  for (const [identity, { boardId, card, size }] of defaults) {
    if (boardCards.has(`${boardId}\0${identity}`)) continue;
    const order = nextOrder.get(boardId);
    nextOrder.set(boardId, order + 1);
    placements.push({
      placementId: entropyId('placement', randomBytes, placementIds),
      boardId, card, deckId: null, order, size, hidden: false,
    });
  }
  return validateCardBoardLayoutDocument({
    schemaVersion: CARD_BOARD_SCHEMA_VERSION, revision: input.revision, placements, decks,
  }, { resolveCardRef });
}

module.exports = {
  createDefaultCardBoardLayout,
  entropyId,
  indexCardBoardAuthority,
  normalizeCardBoardAuthority,
  reconcileCardBoardLayout,
};
