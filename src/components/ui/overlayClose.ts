import { createContext, useContext } from 'react';

/**
 * The close action of the dialog or drawer around a component (null outside one). A form's ActionError uses it when
 * the server answers that the action was already saved (beatplan_back P11-K25): the form closes instead of offering
 * to send it again.
 */
export const OverlayCloseContext = createContext<(() => void) | null>(null);

export const useOverlayClose = () => useContext(OverlayCloseContext);
