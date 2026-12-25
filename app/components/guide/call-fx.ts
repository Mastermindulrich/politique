"use client";

import { createContext } from "react";

/**
 * Whether calls on this device offer video effects. The apps' own call engine does not have them
 * yet (docs/native-calls.md), the website does: the guides only promise what the member will find.
 */
export const CallFx = createContext(true);
