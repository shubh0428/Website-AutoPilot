// Prints how to sign in to the LOCAL demo: the email, the local mailbox, and a one time sign in link.
// Terminal only; nothing here is written to disk.
import { APP, DEMO_EMAIL, readState, signInLink } from "./lib";

const s = readState();
const next = s ? `/${s.slug}/sites/${s.siteId}/agents` : "/app";
console.info(`
  Dashboard:        ${APP}
  Demo login email: ${DEMO_EMAIL}
  How to sign in:   on ${APP}/sign-in enter the email above, then open the local
                    mailbox at http://127.0.0.1:54324 and click the link in the newest email.
  Or one click (valid about 1 hour, works once):
  ${await signInLink(next)}
`);
process.exit(0);
