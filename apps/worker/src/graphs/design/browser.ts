// The design graphs share the worker's single Chromium rather than starting their own. Launching a
// second browser would roughly double the memory peak for no benefit, since the worker runs one job at
// a time anyway.

import type { Browser } from "playwright";
import { sharedChromium } from "../../sense/lens";

export const sharedChromiumForDesign = async (): Promise<Browser> => sharedChromium();
