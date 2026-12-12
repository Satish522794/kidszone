import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const rulesSource = fs.readFileSync('firestore.rules', 'utf8');
const blueprint = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8'));

test('Blueprint collections all have explicit match blocks in Firestore rules', () => {
  const collectionPaths = Object.keys(blueprint.firestore || {});
  assert.ok(collectionPaths.length >= 5);
  for (const colPath of collectionPaths) {
    assert.ok(
      rulesSource.includes(`match ${colPath}`),
      `Missing match block for ${colPath}`
    );
  }
});

test('Dirty Dozen security assertions exist in Firestore rules', () => {
  // 1. Default-deny catch-all
  assert.ok(rulesSource.includes('match /{document=**}'));
  // 2. Email verification requirement prevents email spoofing
  assert.ok(rulesSource.includes('request.auth.token.email_verified == true'));
  // 3. No client writes to /admins
  assert.ok(rulesSource.includes('allow list, create, update, delete: if false;'));
  // 4. Shadow update protection via hasOnly on creates and affectedKeys on updates
  assert.ok(rulesSource.includes('.keys().hasOnly('));
  assert.ok(rulesSource.includes('.affectedKeys().hasOnly('));
  // 5. Image scheme + array bounds guard
  assert.ok(rulesSource.includes('data.images.size() <= 10'));
  assert.ok(rulesSource.includes("matches('^(/assets/|https?://).*')"));
  // 6. Temporal integrity via request.time
  assert.ok(rulesSource.includes('incoming().updatedAt == request.time'));
  assert.ok(rulesSource.includes('incoming().createdAt == existing().createdAt'));
  // 7. Owner isolation on user order list & get
  assert.ok(rulesSource.includes('resource.data.ownerId == request.auth.uid'));
});
