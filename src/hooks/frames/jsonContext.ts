// Shared types of the JSON frame modules.

export type JsonData = Record<string, unknown>;

export interface JsonContext {
    nodeCallRef: { current: string };   // ref of the hook, always read through .current
    now_timestamp: number;              // receive time in ms
    wdHandlesConfFin: boolean;          // the config sync watchdog runs and sets the config finished flag itself
}
