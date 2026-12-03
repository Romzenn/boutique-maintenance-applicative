// Tests d'intégration : l'API doit tourner (docker compose up) avant de lancer `npm test`.
const { test } = require('node:test');
const assert = require('node:assert');

const API = process.env.API_URL || 'http://localhost:3000/api';

async function call(path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  return { status: res.status, body: await res.json() };
}

async function login() {
  const { body } = await call('/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'alice@boutique.test', password: 'alice123' }),
  });
  return body.token;
}

test('GET /health répond ok', async () => {
  const { status, body } = await call('/health');
  assert.strictEqual(status, 200);
  assert.strictEqual(body.status, 'ok');
});

test('POST /login refuse un mauvais mot de passe', async () => {
  const { status } = await call('/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'alice@boutique.test', password: 'faux' }),
  });
  assert.strictEqual(status, 401);
});

test('GET /products/:id renvoie 404 pour un produit inconnu', async () => {
  const { status } = await call('/products/9999');
  assert.strictEqual(status, 404);
});

test('POST /orders exige une connexion', async () => {
  const { status } = await call('/orders', {
    method: 'POST',
    body: JSON.stringify({ items: [{ productId: 1, quantity: 1 }] }),
  });
  assert.strictEqual(status, 401);
});

// --- Ticket #1 : commander le dernier exemplaire ---
// Ces tests modifient le stock : `docker compose down -v` puis `up` pour repartir propre.
async function findProduct(name) {
  const found = [];
  for (let page = 1; page <= 10; page++) {
    const { body } = await call(`/products?page=${page}`);
    found.push(...body.products);
    if (page >= body.totalPages) break;
  }
  return found.find((p) => p.name === name);
}

async function order(token, productId, quantity) {
  return call('/orders', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ items: [{ productId, quantity }] }),
  });
}

const PRODUIT = 'Disque dur externe 2 To';

test('#1 commander une unité de plus que le stock est refusé (400)', async () => {
  const token = await login();
  const before = await findProduct(PRODUIT);
  const { status, body } = await order(token, before.id, before.stock + 1);
  assert.strictEqual(status, 400);
  assert.match(body.error, /Stock insuffisant/);
  const after = await findProduct(PRODUIT);
  assert.strictEqual(after.stock, before.stock);
});

test('#1 commander moins que le stock fonctionne', async () => {
  const token = await login();
  const before = await findProduct(PRODUIT);
  if (before.stock < 2) return; // stock épuisé par un run précédent
  const { status } = await order(token, before.id, 1);
  assert.strictEqual(status, 201);
  const after = await findProduct(PRODUIT);
  assert.strictEqual(after.stock, before.stock - 1);
});

test('#1 commander la totalité du stock fonctionne et laisse le stock à 0', async () => {
  const token = await login();
  const before = await findProduct(PRODUIT);
  assert.ok(before.stock > 0, 'stock déjà à 0 : faire `docker compose down -v` puis `up`');
  const { status, body } = await order(token, before.id, before.stock);
  assert.strictEqual(status, 201, JSON.stringify(body));
  const after = await findProduct(PRODUIT);
  assert.strictEqual(after.stock, 0);
});
