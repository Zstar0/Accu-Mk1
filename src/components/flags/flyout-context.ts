import { createContext } from 'react'

/** True anywhere under the flags flyout. The flyout is a modal sheet, which
 *  cancels wheel and touch scrolling in a popover it opens unless that popover
 *  is modal too. */
export const InFlagsFlyoutContext = createContext(false)
