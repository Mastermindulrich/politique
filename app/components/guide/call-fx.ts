"use client";

import { createContext } from "react";

/**
 * Whether calls on this device offer video effects. App builds before the effects came to the apps'
 * own call engine do not (docs/native-calls.md): the guides only promise what the member will find.
 */
export const CallFx = createContext(true);
