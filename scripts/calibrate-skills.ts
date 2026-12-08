/**
 * Prints bge-small cosine similarities for skill pairs that should and should
 * not match. Used to pick SKILL_MATCH / SKILL_PARTIAL in compareFit.ts.
 *
 *   npx tsx scripts/calibrate-skills.ts
 */
import { canonicalSkill, LocalEmbedder, cosineSimilarity, loadConfig } from '@ci/core';

const pairs: [string, string, 'same' | 'related' | 'different'][] = [
  ['React', 'React.js', 'same'],
  ['PostgreSQL', 'Postgres database', 'same'],
  ['Amazon Web Services', 'AWS cloud', 'same'],
  ['Continuous Integration', 'CI/CD pipelines', 'same'],
  ['Machine Learning', 'ML models', 'same'],
  ['AWS Lambda', 'Serverless', 'related'],
  ['Docker', 'Kubernetes', 'related'],
  ['PostgreSQL', 'MySQL', 'related'],
  ['Express', 'Node.js', 'related'],
  ['GCP', 'AWS', 'related'],
  ['React', 'Kubernetes', 'different'],
  ['Python', 'Figma', 'different'],
  ['Java', 'JavaScript', 'different'],
  ['Go', 'Terraform', 'different'],
  ['TypeScript', 'Leadership', 'different'],
  ['Kafka', 'Excel', 'different'],
];

const config = loadConfig();
const embedder = new LocalEmbedder(config.EMBED_MODEL, config.MODEL_CACHE_DIR);
const names = [...new Set(pairs.flatMap(([a, b]) => [a, b]))];
const vectors = await embedder.embedDocuments(names.map(canonicalSkill));
const byName = new Map(names.map((n, i) => [n, vectors[i] ?? []]));

for (const [a, b, expected] of pairs) {
  const sim = cosineSimilarity(byName.get(a) ?? [], byName.get(b) ?? []);
  process.stdout.write(`${expected.padEnd(10)} ${sim.toFixed(3)}  ${a} ~ ${b}\n`);
}
