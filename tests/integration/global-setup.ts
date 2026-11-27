import { localSupabase } from "../../scripts/lib/local-env";

export default function setup() {
  // Fails fast with a clear message when the local stack is not running.
  localSupabase();
}
