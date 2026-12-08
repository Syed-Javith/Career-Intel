/**
 * Deterministic skill-name normalisation. The LLM is asked for canonical names
 * at extraction time; this catches what it misses, so "JS", "javascript" and
 * "JavaScript (ES6+)" all compare equal.
 */
const ALIASES: Record<string, string> = {
  js: 'javascript',
  es6: 'javascript',
  ecmascript: 'javascript',
  ts: 'typescript',
  node: 'nodejs',
  'node js': 'nodejs',
  reactjs: 'react',
  'react js': 'react',
  vuejs: 'vue',
  nextjs: 'next',
  k8s: 'kubernetes',
  postgres: 'postgresql',
  psql: 'postgresql',
  mongo: 'mongodb',
  golang: 'go',
  py: 'python',
  'amazon web services': 'aws',
  'google cloud': 'gcp',
  'google cloud platform': 'gcp',
  'microsoft azure': 'azure',
  'ci cd': 'cicd',
  'continuous integration': 'cicd',
  ml: 'machine learning',
  ai: 'artificial intelligence',
  llm: 'large language models',
  llms: 'large language models',
  'rest api': 'rest',
  'rest apis': 'rest',
  'restful api': 'rest',
  'restful apis': 'rest',
  'rest api design': 'rest',
  'restful api design': 'rest',
  'rest api development': 'rest',
  'rest services': 'rest',
  'restful services': 'rest',
  restful: 'rest',
  mssql: 'sql server',
  'microsoft sql server': 'sql server',
  'google bigquery': 'bigquery',
  'amazon redshift': 'redshift',
  'next js': 'next',
};

/**
 * One-way implications: having the key skill is evidence of each listed
 * skill, but not the reverse. "PostgreSQL" on a resume shows SQL; "SQL" on a
 * resume does not show PostgreSQL. Embeddings cannot express this direction
 * (they score PostgreSQL~SQL symmetrically), so it is a small explicit table.
 * Keys and values are canonical names.
 */
const IMPLIES: Record<string, readonly string[]> = {
  postgresql: ['sql'],
  mysql: ['sql'],
  mariadb: ['sql'],
  'sql server': ['sql'],
  sqlite: ['sql'],
  oracle: ['sql'],
  snowflake: ['sql'],
  bigquery: ['sql'],
  redshift: ['sql'],
  typescript: ['javascript'],
  next: ['react'],
};

/** The broader skills a canonical skill demonstrates. */
export function impliedSkills(canonical: string): readonly string[] {
  return IMPLIES[canonical] ?? [];
}

/**
 * Skill names worth finding in resume text, as they are usually written, then
 * other spellings. Extraction sometimes leaves out a skill named only in
 * passing ("React frontend" in a project line); mentionedSkills() finds it.
 * Matching is case-sensitive and on whole names. Names that are also ordinary
 * words or first names (Go, Rust, Swift, Spark, Express, Spring, Next, Ruby)
 * are left out on purpose: a text match cannot tell them apart.
 */
const MENTIONABLE: readonly (readonly [name: string, ...also: string[]])[] = [
  ['JavaScript'], ['TypeScript'], ['Node.js', 'NodeJS'], ['React', 'ReactJS', 'React.js'], ['Vue', 'Vue.js'],
  ['Angular'], ['Svelte'], ['Next.js', 'NextJS'], ['Python'], ['Java'], ['Kotlin'], ['C#'], ['C++'], ['PHP'],
  ['Scala'], ['Elixir'], ['FastAPI'], ['Django'], ['Flask'], ['GraphQL'], ['gRPC'],
  ['REST API', 'REST APIs', 'RESTful API', 'RESTful APIs'],
  ['PostgreSQL', 'Postgres'], ['MySQL'], ['MongoDB'], ['Redis'], ['Elasticsearch'], ['DynamoDB'], ['SQLite'],
  ['SQL'], ['Snowflake'], ['BigQuery'], ['Redshift'], ['Kafka'], ['RabbitMQ'], ['Airflow'], ['dbt'],
  ['Docker'], ['Kubernetes', 'k8s', 'K8s'], ['Terraform'], ['Ansible'], ['Helm'], ['AWS'], ['GCP'], ['Azure'],
  ['GitHub Actions'], ['Jenkins'], ['CI/CD'], ['Prometheus'], ['Grafana'], ['Datadog'],
  ['Jest'], ['Playwright'], ['Cypress'], ['pytest'], ['Linux'], ['Git'],
];

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

// Whole names only: "Java" is not found in "JavaScript", "SQL" not in "PostgreSQL" or "PL/SQL".
const MENTION_PATTERNS = MENTIONABLE.map(([name, ...also]) => ({
  name,
  pattern: new RegExp(`(?<![\\w.+#/])(?:${[name, ...also].map(escapeRegExp).join('|')})(?![\\w+#])`),
}));

/** Known skills the text names, each once, in MENTIONABLE order. Pure. */
export function mentionedSkills(text: string): string[] {
  return MENTION_PATTERNS.filter((m) => m.pattern.test(text)).map((m) => m.name);
}

export function canonicalSkill(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ') // "JavaScript (ES6+)" -> "javascript"
    .replace(/\.js\b/g, 'js') // "Node.js" -> "nodejs"
    .replace(/[^a-z0-9+#]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
  return ALIASES[base] ?? ALIASES[base.replace(/\s/g, '')] ?? base;
}
