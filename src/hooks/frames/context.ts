// Shared context handed from useMSG().parseMsg to the frame modules.
// nodeCallRef is the ref of the hook itself (not a copy of its value), so a module always reads and writes the current callsign.

export interface FrameContext {
    msg: DataView;
    msg_len: number;
    nodeCallRef: { current: string };
    now_timestamp: number;     // receive time in ms
    time: string;              // receive time as HH:mm:ss
}
