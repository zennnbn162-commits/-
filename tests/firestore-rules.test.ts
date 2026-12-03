import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const rulesPath = path.join(rootDir, 'firestore.rules');
const blueprintPath = path.join(rootDir, 'firebase-blueprint.json');
const specPath = path.join(rootDir, 'security_spec.md');

test('firestore.rules enforces default-deny, strict admin identity, PII isolation, and schema parity', () => {
  const rules = fs.readFileSync(rulesPath, 'utf8');
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
    firestore: Record<string, unknown>;
  };

  // Global default-deny safety net
  assert.match(rules, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);

  // Admin identity check requires verified email matching admin account
  assert.match(rules, /function isAdmin\(\)/);
  assert.match(rules, /request\.auth\.token\.email_verified == true/);

  // Path ID validation prevents traversal / ID poisoning
  assert.match(rules, /function isValidId\(id\)/);

  // Leads PII isolation: unauthenticated users can NEVER read/list/update/delete leads
  assert.match(rules, /match \/leads\/\{leadId\}\s*\{\s*allow get: if isAdmin\(\)/);
  assert.match(rules, /allow list: if isAdmin\(\);/);
  assert.match(rules, /allow delete: if isAdmin\(\)/);

  // Public lead creation constraints
  assert.match(rules, /data\.status == 'Новий'/);
  assert.match(rules, /data\.source == 'Сайт NEXORA'/);
  assert.match(rules, /data\.ai_analysis == ''/);
  assert.match(rules, /data\.createdAt == request\.time/);
  assert.match(rules, /data\.updatedAt == request\.time/);

  // Relational integrity & budget gate invariants
  assert.match(rules, /exists\(\/databases\/\$\(database\)\/documents\/leads\/\$\(incoming\(\)\.lead_id\)\)/);
  assert.match(rules, /data\.status != 'Активна' \|\| data\.budget_confirmed == 1/);

  // Every collection defined in firebase-blueprint.json must have an explicit match rule
  for (const collectionPath of Object.keys(blueprint.firestore)) {
    const normalized = collectionPath.replace(/^\//, '').split('/')[0];
    assert.ok(
      rules.includes(`match /${normalized}/`),
      `Missing match block for collection /${normalized} in firestore.rules`
    );
  }

  // Verify security_spec.md exists and documents Dirty Dozen scenarios
  const spec = fs.readFileSync(specPath, 'utf8');
  assert.match(spec, /Dirty Dozen/i);
});

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST?.trim();

test(
  'Firestore Emulator Dirty Dozen live rules evaluation (requires FIRESTORE_EMULATOR_HOST)',
  { skip: !emulatorHost },
  async () => {
    const projectId = 'nexora-rules-test';
    const base = `http://${emulatorHost}/emulator/v1/projects/${projectId}`;

    const rulesBody = fs.readFileSync(rulesPath, 'utf8');
    const loadRes = await fetch(`${base}:securityRules`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rules: { files: [{ name: 'firestore.rules', content: rulesBody }] },
      }),
    });
    assert.equal(loadRes.ok, true, 'Failed to push rules to Firestore emulator');

    const docsBase = `http://${emulatorHost}/v1/projects/${projectId}/databases/(default)/documents`;

    // Dirty Dozen #1: Unauthenticated list on /leads -> 403 PERMISSION_DENIED
    const unauthLeads = await fetch(`${docsBase}/leads`);
    assert.equal(unauthLeads.status, 403);

    // Dirty Dozen #3: Unauthenticated create lead with status "Оплата" -> 403 PERMISSION_DENIED
    const forgedLead = await fetch(`${docsBase}/leads/lead_forged_1`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fields: {
          company_name: { stringValue: 'Evil Co' },
          contact_name: { stringValue: 'Attacker' },
          contact_info: { stringValue: '@evil' },
          source: { stringValue: 'Сайт NEXORA' },
          category: { stringValue: 'СТО' },
          needs: { stringValue: 'Hack' },
          potential_amount: { integerValue: '1000' },
          status: { stringValue: 'Оплата' },
          next_action: { stringValue: '' },
          reminder_at: { stringValue: '' },
          ai_analysis: { stringValue: '' },
          created_at: { stringValue: new Date().toISOString() },
          updated_at: { stringValue: new Date().toISOString() },
        },
      }),
    });
    assert.equal(forgedLead.status, 403);
  }
);
