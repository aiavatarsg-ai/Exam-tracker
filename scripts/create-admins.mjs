// Creates or updates exactly two Supabase admin users from environment variables.
// Requires a service role key. Never expose this key with a NEXT_PUBLIC_ prefix and never commit it.
//
// Required in .env.local (or the shell):
//   SUPABASE_SERVICE_ROLE_KEY=...
//   ADMIN_1_EMAIL=admin1@example.com
//   ADMIN_1_PASSWORD=...
//   ADMIN_1_NAME=Admin One
//   ADMIN_2_EMAIL=admin2@example.com
//   ADMIN_2_PASSWORD=...
//   ADMIN_2_NAME=Admin Two
//
// Run:
//   npm run create:admins

import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const index = line.indexOf("=");
    if (index === -1) continue;
    const key = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const fileEnv = loadEnvFile(path.join(process.cwd(), ".env.local"));
const env = { ...fileEnv, ...process.env };

const url = env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY;

if (!url) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL in .env.local");
  process.exit(1);
}

if (!serviceRoleKey) {
  console.error(
    "Missing SUPABASE_SERVICE_ROLE_KEY. Add it locally to .env.local or export it in your shell. Do not prefix it with NEXT_PUBLIC_ and do not commit it."
  );
  process.exit(1);
}

const admins = [1, 2].map((index) => ({
  index,
  email: String(env[`ADMIN_${index}_EMAIL`] || "").trim().toLowerCase(),
  password: String(env[`ADMIN_${index}_PASSWORD`] || ""),
  name: String(env[`ADMIN_${index}_NAME`] || `Admin ${index}`).trim().slice(0, 30),
}));

/** Never print an address in full — logs get shipped and copied around. */
function maskEmail(email) {
  const [name, domain] = email.split("@");
  if (!domain) return "***";
  if (name.length <= 2) return `**@${domain}`;
  return `${name.slice(0, 2)}${"*".repeat(Math.max(2, name.length - 2))}@${domain}`;
}

const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "changeme",
  "change-me-1",
  "change-me-2",
  "admin",
  "admin123",
  "administrator",
  "letmein",
  "qwerty",
  "welcome1",
  "supabase",
  "uncooked",
  "123456789012",
]);

/**
 * Credentials are the one thing this script must not accept casually: both
 * admin accounts previously shipped sharing a single guessable password.
 * Returns a list of problems; empty means the password is acceptable.
 */
function passwordProblems(password, admin, allAdmins) {
  const problems = [];
  const lower = password.toLowerCase();

  if (password.length < 12) problems.push("must be at least 12 characters");
  if (password.length > 256) problems.push("must be at most 256 characters");

  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (classes < 3) problems.push("must mix at least three of lowercase, uppercase, digits and symbols");

  if (COMMON_PASSWORDS.has(lower)) problems.push("is a well-known default");
  if (/^(.)\1+$/.test(password)) problems.push("is a single repeated character");
  if (/^(?:0123|1234|2345|3456|4567|5678|6789|abcd|qwer)/.test(lower)) problems.push("is a keyboard or number sequence");

  const localPart = admin.email.split("@")[0]?.toLowerCase() ?? "";
  if (localPart.length >= 4 && lower.includes(localPart)) problems.push("contains the account's email name");

  for (const other of allAdmins) {
    if (other.index !== admin.index && other.password === password) {
      problems.push(`is identical to ADMIN_${other.index}_PASSWORD — the two admins must not share a password`);
    }
  }

  return problems;
}

const passwordErrors = admins.flatMap((admin) =>
  passwordProblems(admin.password, admin, admins).map((problem) => `ADMIN_${admin.index}_PASSWORD ${problem}.`)
);

if (passwordErrors.length) {
  for (const message of passwordErrors) console.error(message);
  console.error("Pick two different, strong passwords and update .env.local before running this again.");
  process.exit(1);
}

for (const admin of admins) {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(admin.email)) {
    console.error(`ADMIN_${admin.index}_EMAIL is missing or invalid.`);
    process.exit(1);
  }
  if (admin.name.length < 1) {
    console.error(`ADMIN_${admin.index}_NAME is missing.`);
    process.exit(1);
  }
}

if (admins[0].email === admins[1].email) {
  console.error("ADMIN_1_EMAIL and ADMIN_2_EMAIL must be different.");
  process.exit(1);
}

// The key must actually be the service-role JWT. Pasting the anon key here would
// silently fail every privileged call below with a confusing permission error.
function jwtRole(key) {
  const parts = String(key).split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return typeof payload?.role === "string" ? payload.role : null;
  } catch {
    return null;
  }
}

const serviceRoleClaims = jwtRole(serviceRoleKey);
if (serviceRoleClaims !== null && serviceRoleClaims !== "service_role") {
  console.error(
    `SUPABASE_SERVICE_ROLE_KEY is a "${serviceRoleClaims}" key, not the service-role key. ` +
      "Copy it from Project Settings → API → service_role (secret)."
  );
  process.exit(1);
}

const supabase = createClient(url, serviceRoleKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

async function listAllUsers() {
  const users = [];
  let page = 1;
  const perPage = 1000;
  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) throw new Error(`Could not list users: ${error.message}`);
    users.push(...(data?.users ?? []));
    if ((data?.users?.length ?? 0) < perPage) break;
    page += 1;
  }
  return users;
}

async function main() {
  const authUsers = await listAllUsers();
  const authByEmail = new Map(authUsers.map((user) => [String(user.email).toLowerCase(), user]));
  const targetEmails = new Set(admins.map((admin) => admin.email));

  const { data: adminProfiles, error: adminError } = await supabase
    .from("profiles")
    .select("id, display_name, role")
    .eq("role", "admin");
  if (adminError) throw new Error(`Could not read existing admin profiles: ${adminError.message}`);

  const existingAdminUsers = (adminProfiles ?? []).map((profile) => {
    const user = authUsers.find((candidate) => candidate.id === profile.id);
    return { ...profile, email: user?.email ? String(user.email).toLowerCase() : null };
  });

  const unexpected = existingAdminUsers.filter((row) => !row.email || !targetEmails.has(row.email));
  if (unexpected.length) {
    console.error(
      "Found an existing admin that is not one of your two target admin emails. Refusing to proceed to avoid creating a third admin."
    );
    for (const row of unexpected) {
      console.error(`- ${row.email ? maskEmail(row.email) : "unknown email"} (${row.id})`);
    }
    process.exit(1);
  }

  for (const admin of admins) {
    const existing = authByEmail.get(admin.email);
    const payload = {
      password: admin.password,
      email_confirm: true,
      user_metadata: { display_name: admin.name },
    };

    let userId;
    if (existing) {
      const { data, error } = await supabase.auth.admin.updateUserById(existing.id, payload);
      if (error) throw new Error(`Could not update ${maskEmail(admin.email)}: ${error.message}`);
      userId = data.user.id;
      console.log(`Updated auth user: ${maskEmail(admin.email)}`);
    } else {
      const { data, error } = await supabase.auth.admin.createUser({
        email: admin.email,
        ...payload,
      });
      if (error) throw new Error(`Could not create ${maskEmail(admin.email)}: ${error.message}`);
      userId = data.user.id;
      console.log(`Created auth user: ${maskEmail(admin.email)}`);
    }

    const { error: profileError } = await supabase
      .from("profiles")
      .upsert(
        {
          id: userId,
          display_name: admin.name,
          role: "admin",
          leaderboard_visible: true,
        },
        { onConflict: "id" }
      );
    if (profileError) throw new Error(`Could not promote ${maskEmail(admin.email)}: ${profileError.message}`);
    console.log(`Role set to admin: ${maskEmail(admin.email)}`);
  }

  const { data: finalAdmins, error: finalError } = await supabase
    .from("profiles")
    .select("id, display_name")
    .eq("role", "admin");
  if (finalError) throw new Error(`Could not verify admin count: ${finalError.message}`);

  console.log(`Done. Supabase now has ${finalAdmins.length} admin profile(s).`);
  if (finalAdmins.length !== 2) {
    console.error("Expected exactly 2 admins. Inspect profiles table before publishing.");
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
