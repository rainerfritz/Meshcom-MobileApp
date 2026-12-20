// Characterisation ("golden") tests for useMSG().parseMsg.
//
// Every case feeds one or more hand-built frames (DataView) to the hook and records every observable effect:
// return value (or rejection), changes in all stores the handler writes, calls into DatabaseService (mocked),
// calls into the ConfigSyncWatchdog (mocked), LogS.log lines and the ConfigObject state.
// The recorded effects are pinned as named snapshots in __snapshots__/MessageHandler.golden.test.ts.snap.
// The snapshot is the spec of the current behaviour: it must not change when the handler is restructured.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { Store } from 'pullstate';

const mocks = vi.hoisted(() => ({
    getPos: vi.fn(),
    writePos: vi.fn(),
    ackTxtMsg: vi.fn(),
    noteActivity: vi.fn(),
    noteType: vi.fn(),
    isRunning: vi.fn(),
}));

vi.mock('../../DBservices/DataBaseService', () => ({
    default: { getPos: mocks.getPos, writePos: mocks.writePos, ackTxtMsg: mocks.ackTxtMsg },
}));

vi.mock('../../utils/ConfigSyncWatchdog', () => ({
    default: {
        getInstance: () => ({
            noteActivity: mocks.noteActivity,
            noteType: mocks.noteType,
            isRunning: mocks.isRunning,
        }),
    },
}));

import { useMSG } from '../MessageHandler';
import LogS from '../../utils/LogService';
import ConfigObject from '../../utils/ConfigObject';
import { PosType } from '../../utils/AppInterfaces';
import ConfigStore from '../../store/ConfStore';
import ShouldConfStore from '../../store/ShouldConfNode';
import GpsDataStore from '../../store/GpsData';
import WxDataStore from '../../store/WxData';
import ScanI2CStore from '../../store/ScanI2CStore';
import SensorSettingsStore from '../../store/SensorSettings';
import NodeInfoStore from '../../store/NodeInfoStore';
import BleConfigFinish from '../../store/BLEConfFin';
import WifiSettingsStore from '../../store/WifiSettings';
import NodeSettingsStore from '../../store/NodeSettingsStore';
import AprsSettingsStore from '../../store/AprSettingsStore';
import NodeSettingsStoreS1 from '../../store/NodeSettingsStoreS1';
import NodeInfoStoreS1 from '../../store/NodeInfoStoreS1';
import NodeInfoStoreS2 from '../../store/NodeInfoStoreS2';
import SensorSettingsS1Store from '../../store/SensorSettingsS1';
import WifiSettingsStore2 from '../../store/WiFiSettings2';

// ---------------------------------------------------------------------------
// pinned time: 2026-03-15 10:20:30 UTC
// ---------------------------------------------------------------------------
process.env.TZ = 'UTC';
const NOW = Date.UTC(2026, 2, 15, 10, 20, 30);
const NODE_TS_S = Math.floor(Date.UTC(2026, 2, 15, 10, 0, 0) / 1000);

// ---------------------------------------------------------------------------
// store tracking
// ---------------------------------------------------------------------------
type Json = unknown;
const clone = (v: Json): Json => JSON.parse(JSON.stringify(v));

interface Tracked {
    name: string;
    initial: Json;
    current: () => Json;
    reset: () => void;
}

const track = <S extends object>(name: string, store: Store<S>): Tracked => {
    const initial = clone(store.getRawState());
    return {
        name,
        initial,
        current: () => clone(store.getRawState()),
        reset: () => store.replace(clone(initial) as S),
    };
};

const tracked: Tracked[] = [
    track('ConfigStore', ConfigStore),
    track('ShouldConfStore', ShouldConfStore),
    track('GpsDataStore', GpsDataStore),
    track('WxDataStore', WxDataStore),
    track('ScanI2CStore', ScanI2CStore),
    track('SensorSettingsStore', SensorSettingsStore),
    track('NodeInfoStore', NodeInfoStore),
    track('BleConfigFinish', BleConfigFinish),
    track('WifiSettingsStore', WifiSettingsStore),
    track('NodeSettingsStore', NodeSettingsStore),
    track('AprsSettingsStore', AprsSettingsStore),
    track('NodeSettingsStoreS1', NodeSettingsStoreS1),
    track('NodeInfoStoreS1', NodeInfoStoreS1),
    track('NodeInfoStoreS2', NodeInfoStoreS2),
    track('SensorSettingsS1Store', SensorSettingsS1Store),
    track('WifiSettingsStore2', WifiSettingsStore2),
];

// list of changed leaf values between two JSON values
const diff = (path: string, a: Json, b: Json, out: string[]): void => {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    const isObj = (v: Json): v is Record<string, Json> => v !== null && typeof v === 'object' && !Array.isArray(v);
    if (isObj(a) && isObj(b)) {
        const keys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)])).sort();
        for (const k of keys) diff(path + '.' + k, a[k], b[k], out);
        return;
    }
    out.push(`${path}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
};

// ---------------------------------------------------------------------------
// frame builders (layout from wire-format, see MessageHandler.ts / AprsParser.ts)
// ---------------------------------------------------------------------------
const bytes = (s: string): number[] => Array.from(s).map(c => c.charCodeAt(0));
const dv = (arr: number[]): DataView => new DataView(new Uint8Array(arr).buffer);
const u32le = (n: number): number[] => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const u32be = (n: number): number[] => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

interface TextOpts {
    sep?: number;              // 58 ':' text, 33 '!' pos
    id?: number;
    flags?: number;
    route: string;             // e.g. "OE1KFR-4>*" or "OE1KFR-7>OE1KFR-1,9"
    payload?: number[];        // bytes after the separator
    trailer?: number[];        // bytes after the 0x00 terminator, default HW 10 MOD 3 FCS 0x15D5
    ts?: number | null;        // node unix timestamp (s), null = none appended
}

// 0x40 frame: [0x40, sep, id x4 LE, flags, route..., sep, payload, 0x00, trailer..., ts x4 BE, pad]
const frame40 = (o: TextOpts): DataView => {
    const sep = o.sep ?? 58;
    const arr = [0x40, sep, ...u32le(o.id ?? 0x00025236), o.flags ?? 0x05, ...bytes(o.route), sep, ...(o.payload ?? []), 0x00];
    arr.push(...(o.trailer ?? [10, 3, 0x15, 0xd5]));
    if (o.ts !== null) arr.push(...u32be(o.ts ?? NODE_TS_S), 0x00);
    return dv(arr);
};
const textFrame = (route: string, text: string, extra: Partial<TextOpts> = {}): DataView =>
    frame40({ route, payload: bytes(text), ...extra });
const posFrame = (route: string, pos: string, extra: Partial<TextOpts> = {}): DataView =>
    frame40({ route, sep: 33, payload: bytes(pos), ...extra });
// 0x41 ack: [0x40, 0x41, id x4 LE, state, (n, call...)]
const ackFrame = (state: number, tail: number[] = [], id = 0x1234): DataView =>
    dv([0x40, 0x41, ...u32le(id), state, ...tail]);
const jsonFrame = (json: string): DataView => dv([0x44, ...bytes(json), 0x00]);
const jsonObjFrame = (o: Record<string, unknown>): DataView => jsonFrame(JSON.stringify(o));

// ---------------------------------------------------------------------------
// harness
// ---------------------------------------------------------------------------
interface Effects {
    results: string[];
    db: string[];
    watchdog: string[];
    logs: string[];
    changes: string[];
    configObject: string[];
}

const OWN = 'DK5EN-99';
const ownInfo = (call: string = OWN) => jsonObjFrame({ TYP: 'I', FWVER: 'C 4.35 d', CALL: call, ID: 3215539008, HWID: 10, MAXV: 4.24, ATXT: '', BLE: 'short', BATP: 50, BATV: 3.91 });

let logLines: string[] = [];
let dbLines: string[] = [];
let logSpy: ReturnType<typeof vi.spyOn>;
const initialConf = clone(ConfigObject.getConf());
const initialPos = clone(ConfigObject.own_position) as typeof ConfigObject.own_position;

const confSummary = (): string[] => {
    const out: string[] = [];
    diff('conf', initialConf, clone(ConfigObject.getConf()), out);
    diff('own_position', initialPos, clone(ConfigObject.own_position), out);
    return out;
};

const describeResult = async (p: Promise<unknown>): Promise<string> => {
    try {
        const v = await p;
        return 'resolved: ' + JSON.stringify(v === undefined ? '<undefined>' : v);
    } catch (e) {
        return 'rejected: ' + (e instanceof Error ? e.constructor.name + ': ' + e.message : String(e));
    }
};

interface Run {
    setup?: DataView[];            // frames fed (and awaited) before recording, e.g. node info for the own call
    frames: DataView[];
    parallel?: boolean;            // true: all frames are started without awaiting, like the BLE notification path
    dbPos?: PosType | null | 'throw';
    wdRunning?: boolean;
    afterSetup?: (api: ReturnType<typeof useMSG>) => void;
}

const run = async (r: Run): Promise<Effects> => {
    const { result } = renderHook(() => useMSG());
    for (const f of r.setup ?? []) await result.current.parseMsg(f);
    r.afterSetup?.(result.current);

    // start recording
    logLines = [];
    dbLines = [];
    mocks.noteActivity.mockClear();
    mocks.noteType.mockClear();
    mocks.isRunning.mockReset();
    mocks.isRunning.mockReturnValue(r.wdRunning ?? false);
    mocks.getPos.mockReset();
    mocks.getPos.mockImplementation(async (call: string) => {
        dbLines.push('getPos ' + call);
        if (r.dbPos === 'throw') throw new Error('db down');
        return r.dbPos === undefined ? null : r.dbPos === null ? null : clone(r.dbPos);
    });
    mocks.writePos.mockReset();
    mocks.writePos.mockImplementation(async (p: PosType) => { dbLines.push('writePos ' + JSON.stringify(p)); });
    mocks.ackTxtMsg.mockReset();
    mocks.ackTxtMsg.mockImplementation(async (...a: unknown[]) => { dbLines.push('ackTxtMsg ' + JSON.stringify(a)); });
    const before = tracked.map(t => t.current());
    const confBefore = confSummary();

    const results: string[] = [];
    if (r.parallel) {
        const ps = r.frames.map(f => describeResult(result.current.parseMsg(f)));
        results.push(...await Promise.all(ps));
    } else {
        for (const f of r.frames) results.push(await describeResult(result.current.parseMsg(f)));
    }

    const changes: string[] = [];
    tracked.forEach((t, i) => diff(t.name, before[i], t.current(), changes));
    const confAfter = confSummary();
    const configObject = confAfter.filter(l => !confBefore.includes(l));
    return {
        results,
        db: dbLines,
        watchdog: [
            ...mocks.noteActivity.mock.calls.map(() => 'noteActivity'),
            ...mocks.noteType.mock.calls.map(c => 'noteType ' + JSON.stringify(c)),
        ],
        logs: logLines,
        changes,
        configObject,
    };
};

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    logSpy = vi.spyOn(LogS, 'log').mockImplementation((level: number, m: string) => { logLines.push(`[${level}] ${m}`); });
    tracked.forEach(t => t.reset());
    ConfigObject.resetConf();
    ConfigObject.setOwnPosition(clone(initialPos) as typeof initialPos);
});

afterEach(() => {
    logSpy.mockRestore();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

const golden = (name: string, r: Run | (() => Run)) =>
    it(name, async () => {
        const eff = await run(typeof r === 'function' ? r() : r);
        expect(eff).toMatchSnapshot();
    });

const asOwn = { setup: [ownInfo()] };

// ---------------------------------------------------------------------------
// 0x40 text frames
// ---------------------------------------------------------------------------
describe('0x40 text', () => {
    golden('text to all (broadcast)', { frames: [textFrame('OE1KFR-4>*', 'Hello mesh')] });
    golden('text to all with via route', { frames: [textFrame('OE1KFR-7>OE1KFR-1,OE1KFR-2,*', 'via text')] });
    golden('text to a group', { frames: [textFrame('OE1KFR-4>262', 'group text')] });
    golden('text to a group via a node', { frames: [textFrame('OE1KFR-7>OE1KFR-1,9', 'group via')] });
    golden('text to a callsign (DM) of a third station is dropped', { ...asOwn, frames: [textFrame('OE1KFR-4>OE1ABC-2', 'not for us')] });
    golden('text as DM to the own call', { ...asOwn, frames: [textFrame('OE1KFR-4>' + OWN, 'private hello')] });
    golden('text as DM to the own call via a node', { ...asOwn, frames: [textFrame('OE1KFR-4>OE1KFR-1,' + OWN, 'private via')] });
    golden('DM without a known own call (no node info yet)', { frames: [textFrame('OE1KFR-4>OE1ABC-2', 'before node info')] });
    golden('own echo of a sent DM strips the {NNN suffix', { ...asOwn, frames: [textFrame(OWN + '>OE1ABC-2', 'sent by me{123')] });
    golden('own echo of a broadcast keeps the {NNN suffix', { ...asOwn, frames: [textFrame(OWN + '>*', 'sent by me{123')] });
    golden('text from others with {123 ack request is kept', { ...asOwn, frames: [textFrame('OE1KFR-4>' + OWN, 'ack me please{123')] });
    golden('text with { inside is kept for an own echo DM', { ...asOwn, frames: [textFrame(OWN + '>OE1ABC-2', 'json {a} text{7')] });
    golden('text with invalid UTF-8 bytes', { frames: [frame40({ route: 'OE1KFR-4>*', payload: [0x48, 0xff, 0xfe, 0x69, 0xc3, 0x28, 0x21] })] });
    golden('text with valid multibyte UTF-8', { frames: [frame40({ route: 'OE1KFR-4>*', payload: [0xc3, 0xa4, 0xc3, 0xb6, 0xe2, 0x82, 0xac] })] });
    golden('text with app_offline flag (no notify)', { frames: [textFrame('OE1KFR-4>*', 'replay', { flags: 0x25 })] });
    golden('text with node timestamp out of range falls back to now', { frames: [textFrame('OE1KFR-4>*', 'old clock', { ts: 1000 })] });
    golden('text without node timestamp trailer', { frames: [textFrame('OE1KFR-4>*', 'no ts', { ts: null, trailer: [] })] });
    golden('text without separator after the route', { frames: [dv([0x40, 58, ...u32le(5), 5, ...bytes('OE1KFR-4>*'), 0x00])] });
    golden('timestamp message {CET} is discarded', { frames: [textFrame('OE1KFR-4>*', '{CET}2026-03-15 10:00:00')] });
    golden('I2C scan result goes to the scan store', { frames: [textFrame('OE1KFR-4>*', '[I2C-1] 0x3c 0x76')] });
    golden('text from "response" is not returned', { frames: [textFrame('response>*', 'something')] });
    golden('same message id twice in parallel', { frames: [textFrame('OE1KFR-4>*', 'a'), textFrame('OE1KFR-4>*', 'b')], parallel: true });
});

// ---------------------------------------------------------------------------
// -- command answers
// ---------------------------------------------------------------------------
describe('0x40 -- command answers', () => {
    const cmds = [
        '--gateway on', '--gateway off', '--bme on', '--bme off', '--bmp on', '--bmp off', '--bmx on', '--bmx off',
        '--gps on', '--gps off', '--display off', '--display on', '--button on', '--button off', '--track on', '--track off',
        '--onewire on', '--onewire off', '--lps33 on', '--lps33 off', '--mesh on', '--mesh off', '--680 on', '--680 off',
        '--811 on', '--811 off',
        '--BAT 3.91 87', '--BAT x y',
        '--txpower 22', '--txpower 0', '--txpower 31', '--txpower abc',
        '--utcoff 2', '--utcoff -15', '--utcoff 31', '--utcoff -16',
    ];
    for (const c of cmds) {
        // start from the opposite of the answer, so that every switch is visible in the store diff
        // (--display is stored the other way round: the flag is true when the display is off)
        const opposite = c.endsWith(' on') === c.startsWith('--display');
        golden('command answer ' + c, {
            afterSetup: () => ConfigStore.update(s => {
                const cfg = s.config as unknown as Record<string, unknown>;
                for (const k of Object.keys(cfg)) if (typeof cfg[k] === 'boolean') cfg[k] = opposite;
            }),
            frames: [textFrame('OE1KFR-4>*', c)],
        });
    }
    golden('unknown command answer is shown as text', { frames: [textFrame('OE1KFR-4>*', '--whatever 1')] });
    golden('command answer without value', { frames: [textFrame('OE1KFR-4>*', '--gateway')] });
});

// ---------------------------------------------------------------------------
// 0x40 position frames
// ---------------------------------------------------------------------------
describe('0x40 position', () => {
    golden('position with weather values', {
        frames: [posFrame('9V1LH-1,OE1KBC-12>*', '0122.64N/10356.52E#/B=005/A=000161/P=1004.9/H=40.2/T=28.9/Q=1005.4', { flags: 0x01 })],
    });
    golden('position with a comment and a long trailer', {
        frames: [posFrame('OE1KFR-4>*', '4711.55N/01444.60E_MeshCom Zeltweg /B=089/A=002451', { trailer: [10, 3, 0x15, 0xd5, 17, 9, 0x41, 0x7e] })],
    });
    golden('position plain', { frames: [posFrame('OE1KFR-4>*', '4823.68N/01631.60E&')] });
    golden('position 0.0 / 0.0 is discarded', { frames: [posFrame('OE1KFR-4>*', '0000.00N/00000.00E&')] });
    golden('position not parsable is discarded', { frames: [posFrame('OE1KFR-4>*', 'garbage')] });
    golden('position without trailer', { frames: [posFrame('OE1KFR-4>*', '4823.68N/01631.60E&', { trailer: [], ts: null })] });
    golden('position in a DM-shaped route', { frames: [posFrame('OE1KFR-4>OE1KFR-2', '4823.68N/01631.60E&')] });
});

// ---------------------------------------------------------------------------
// 0x41 acks, 0x80, unknown, short
// ---------------------------------------------------------------------------
describe('0x40 0x41 ack', () => {
    golden('ack from node, old format (7 bytes)', { frames: [ackFrame(1)] });
    golden('ack from gateway with attribution call', { frames: [ackFrame(2, [8, ...bytes('OE1KFR-1')])] });
    golden('ack with attribution length 0', { frames: [ackFrame(2, [0])] });
    golden('ack with attribution longer than the frame', { frames: [ackFrame(2, [9, ...bytes('OE1')])] });
    golden('ack with invalid UTF-8 call', { frames: [ackFrame(1, [3, 0xff, 0xfe, 0x41])] });
});

describe('other flags and broken frames', () => {
    golden('0x80 config frame is ignored', { frames: [dv([0x80, 0x05, ...bytes('OE1KFR-4'), 0, 0, 0])] });
    golden('unknown flag byte', { frames: [dv([0x99, 1, 2, 3])] });
    golden('0x91 flag byte is not handled', { frames: [dv([0x91, 1, 2, 3])] });
    golden('empty frame', { frames: [new DataView(new ArrayBuffer(0))] });
    golden('one byte 0x40', { frames: [dv([0x40])] });
    golden('one byte 0x44', { frames: [dv([0x44])] });
    golden('two bytes 0x40 text', { frames: [dv([0x40, 58])] });
    golden('0x40 text frame too short for the call', { frames: [dv([0x40, 58, 1, 0, 0, 0, 5])] });
    golden('0x40 text without > in the callsign', { frames: [dv([0x40, 58, 1, 0, 0, 0, 5, ...bytes('OE1KFR'), 0])] });
    golden('0x40 with unknown msg type byte', { frames: [dv([0x40, 0x7a, 1, 0, 0, 0, 5, ...bytes('OE1KFR-4>*:x'), 0])] });
    golden('0x41 ack frame shorter than 7 bytes', { frames: [dv([0x40, 0x41, 1, 0, 0, 0])] });
    golden('0x44 with unknown data type byte', { frames: [dv([0x44, 0x5a, ...bytes('{"TYP":"G"}'), 0])] });
});

// ---------------------------------------------------------------------------
// 0x44 JSON frames
// ---------------------------------------------------------------------------
const gps = { TYP: 'G', LAT: 48.23804855, LON: 16.31670952, ALT: 244, SAT: 7, SFIX: true, HDOP: 1, RATE: 1200, NEXT: 1049, DIST: 0, DIRn: 0, DIRo: 0, DATE: '2024-01-28 19:50:21' };
const wx = { TYP: 'W', TEMP: 21.5437355, TOUT: 19.9375, HUM: 52.65787888, PRES: 1007.27002, QNH: 1036.137817, ALT: 49, GAS: 41.37799835, CO2: 3 };
const ownPosDb: PosType = {
    timestamp: 1, callSign: OWN, lat: 1, lon: 2, alt: 3, bat: '50', hw: 'TLORA', pressure: 0, temperature: 0, humidity: 0, qnh: 0,
    comment: 'c', temp_2: 0, co2: 0, alt_press: 0, gas_res: 0, neighbour_count: 0, groups: ' ', symbol_table: '/', symbol: '#',
};

describe('0x44 JSON', () => {
    golden('I node info', { frames: [ownInfo()] });
    golden('I node info with callsign not set', { frames: [ownInfo('XX0XXX-00')] });
    golden('I node info with empty callsign', { frames: [ownInfo('')] });
    golden('I node info with missing fields gets defaults', { frames: [jsonFrame('{"TYP":"I","CALL":"DK5EN-98"}')] });
    golden('IS1 build date', { frames: [jsonFrame('{"TYP":"IS1","BDATE":"20260925-110603"}')] });
    golden('IS2 charge state', { frames: [jsonFrame('{"TYP":"IS2","CHG":"charging","CHGMA":312}')] });
    golden('SE sensor settings', { frames: [jsonFrame('{"TYP":"SE","BME":true,"BMP":false,"680":true,"811":false,"LPS33":true,"OW":true,"OWPIN":4}')] });
    golden('SW wifi settings', { frames: [jsonFrame('{"TYP":"SW","SSID":"mynet","IP":"192.168.1.123","GW":"192.168.1.1","DNS":"192.168.1.1","SUB":"255.255.255.0","AP":false}')] });
    golden('S2 wifi settings 2', { frames: [jsonFrame('{"TYP":"S2","OWNIP":"10.0.0.2","OWNGW":"10.0.0.1","OWNMS":"255.255.255.0","OWNDNS":"10.0.0.1","EUDP":true,"EUDPIP":"10.0.0.9","TXPOW":14}')] });
    golden('SN node settings', { frames: [jsonFrame('{"TYP":"SN","GW":true,"DISP":true,"BTN":false,"MSH":true,"GPS":false,"TRACK":false,"UTCOF":28.2730,"TXP":22,"MQRG":433.175,"MSF":11,"MCR":6,"MBW":250,"GWNPOS":false}')] });
    golden('SN1 node settings S1', { frames: [jsonFrame('{"TYP":"SN1","VIA":true,"VIACALL":"OE1KFR-12","WSPWD":"","ASYM":false,"TZ":"CET-1CEST,M3.5.0,M10.5.0/3"}')] });
    golden('SN2 merged into SN and SN1', {
        setup: [
            jsonFrame('{"TYP":"SN","GW":true,"DISP":true,"BTN":false,"MSH":true,"GPS":false,"TRACK":false,"UTCOF":1.0,"TXP":22,"MQRG":433.175,"MSF":11,"MCR":6,"MBW":250,"GWNPOS":false}'),
            jsonFrame('{"TYP":"SN1","VIA":true,"VIACALL":"OE1KFR-12","WSPWD":"","ASYM":false,"TZ":"CET"}'),
        ],
        frames: [jsonFrame('{"TYP":"SN2","GWS":"","BLED":true,"CHGLED":true,"BLEDS":false,"NCON":false,"KISS":0,"BEEP":false}')],
    });
    golden('S1 sensor settings S1', { frames: [jsonFrame('{"TYP":"S1","INA226":true,"SHUNT":0.1,"IMAX":3,"SAMP":16}')] });
    golden('SA aprs settings with known symbol', { frames: [jsonFrame('{"TYP":"SA","ATXT":"none","SYMID":"/","SYMCD":"#","NAME":"Stn"}')] });
    golden('SA aprs settings with unknown symbol', { frames: [jsonFrame('{"TYP":"SA","ATXT":"none","SYMID":"/","SYMCD":"\\u007f","NAME":"Stn"}')] });
    golden('SA aprs settings with alternate table', { frames: [jsonFrame('{"TYP":"SA","ATXT":"none","SYMID":"\\\\","SYMCD":"#","NAME":"Stn"}')] });
    golden('SA aprs settings with other table id', { frames: [jsonFrame('{"TYP":"SA","ATXT":"none","SYMID":"X","SYMCD":"#","NAME":"Stn"}')] });
    golden('CONFFIN with watchdog not running sets the flag', { frames: [jsonFrame('{"TYP":"CONFFIN"}')], wdRunning: false });
    golden('CONFFIN with watchdog running leaves the flag to it', { frames: [jsonFrame('{"TYP":"CONFFIN"}')], wdRunning: true });
    golden('AL applink status valid', { frames: [jsonFrame('{"TYP":"AL","ON":1,"IP":"10.0.0.5","PORT":8002,"PW":1,"SES":0}')] });
    golden('AL applink status invalid', { frames: [jsonFrame('{"TYP":"AL"}')] });
    golden('unknown JSON TYP', { frames: [jsonFrame('{"TYP":"ZZ","A":1}')] });
    golden('JSON without TYP', { frames: [jsonFrame('{"A":1}')] });
    golden('JSON TYP numeric', { frames: [jsonFrame('{"TYP":5}')] });
});

describe('0x44 JSON G / W / MH with database', () => {
    golden('G gps, own call known, position not in DB', { ...asOwn, frames: [jsonObjFrame(gps)] });
    golden('G gps, own call known, position in DB', { ...asOwn, frames: [jsonObjFrame(gps)], dbPos: ownPosDb });
    golden('G gps, node call not set (no DB write)', { setup: [ownInfo('XX0XXX-00')], frames: [jsonObjFrame(gps)] });
    golden('G gps, no node info yet (empty call reference)', { frames: [jsonObjFrame(gps)] });
    golden('G gps, database read fails', { ...asOwn, frames: [jsonObjFrame(gps)], dbPos: 'throw' });
    golden('W weather, position in DB', { ...asOwn, frames: [jsonObjFrame(wx)], dbPos: ownPosDb });
    golden('W weather, position not in DB', { ...asOwn, frames: [jsonObjFrame(wx)] });
    golden('MH mheard normal', {
        ...asOwn,
        frames: [jsonFrame('{"TYP":"MH","CALL":"OE1KFR-2","DATE":"2023-01-01","TIME":"00:00:41","PLT":33,"HW":10,"MOD":3,"RSSI":-44,"SNR":6}')],
    });
    golden('MH mheard with missing fields', { ...asOwn, frames: [jsonFrame('{"TYP":"MH","CALL":"OE1KFR-2"}')] });
    golden('MH mheard from XX0XXX-00', { ...asOwn, frames: [jsonFrame('{"TYP":"MH","CALL":"XX0XXX-00"}')] });
    golden('MH mheard before node call is known', { frames: [jsonFrame('{"TYP":"MH","CALL":"OE1KFR-2"}')] });
    golden('MH mheard is the own node', { ...asOwn, frames: [jsonFrame('{"TYP":"MH","CALL":"' + OWN + '"}')] });
    golden('G then W then I started without awaiting (overlap)', {
        frames: [jsonObjFrame(gps), jsonObjFrame(wx), ownInfo()],
        parallel: true,
        dbPos: ownPosDb,
    });
    golden('I then G then W started without awaiting (overlap)', {
        frames: [ownInfo(), jsonObjFrame(gps), jsonObjFrame(wx)],
        parallel: true,
        dbPos: ownPosDb,
    });
});

describe('0x44 broken JSON', () => {
    golden('JSON not ending with }', { frames: [jsonFrame('{"TYP":"G"')] });
    golden('JSON with a syntax error', { frames: [jsonFrame('{"TYP":"G",}')] });
    golden('JSON empty object', { frames: [jsonFrame('{}')] });
    golden('JSON only brace', { frames: [jsonFrame('{')] });
    golden('JSON truncated by a zero byte', { frames: [dv([0x44, ...bytes('{"TYP":"I","CALL":'), 0, ...bytes('"X"}')])] });
    golden('JSON with invalid UTF-8', { frames: [dv([0x44, ...bytes('{"TYP":"I","CALL":"A'), 0xff, ...bytes('"}'), 0])] });
    golden('JSON with a field of the wrong type', { frames: [jsonFrame('{"TYP":"SN","GW":"true","UTCOF":"x","TXP":"22"}')] });
});

// ---------------------------------------------------------------------------
// hook surface and helpers
// ---------------------------------------------------------------------------
describe('hook surface', () => {
    it('returns parseMsg, convSTRtoARR, convBARRtoStr and resetNodeCall', () => {
        const { result } = renderHook(() => useMSG());
        expect(Object.keys(result.current).sort()).toMatchSnapshot();
    });

    it('convSTRtoARR and convBARRtoStr', () => {
        const { result } = renderHook(() => useMSG());
        const { convSTRtoARR, convBARRtoStr } = result.current;
        expect({
            toArr: convSTRtoARR('A-z 0\u00e4'),
            empty: convBARRtoStr([]),
            ascii: convBARRtoStr([72, 105]),
            utf8: convBARRtoStr([0xc3, 0xa4]),
            invalid: convBARRtoStr([0x48, 0xff, 0x69]),
            over255: convBARRtoStr([256 + 65, -1]),
        }).toMatchSnapshot();
    });

    golden('resetNodeCall forgets the own call', {
        ...asOwn,
        afterSetup: api => api.resetNodeCall(),
        frames: [textFrame('OE1KFR-4>' + OWN, 'private after reset'), jsonObjFrame(gps)],
    });

    it('node call reference is kept across renders of the same hook', async () => {
        const { result, rerender } = renderHook(() => useMSG());
        await result.current.parseMsg(ownInfo());
        rerender();
        logLines = [];
        const r = await describeResult(result.current.parseMsg(textFrame(OWN + '>OE1ABC-2', 'echo{9')));
        expect(r).toMatchSnapshot();
    });

    it('each hook instance has its own node call reference', async () => {
        const a = renderHook(() => useMSG());
        const b = renderHook(() => useMSG());
        await a.result.current.parseMsg(ownInfo());
        const ra = await describeResult(a.result.current.parseMsg(textFrame(OWN + '>OE1ABC-2', 'echo{9')));
        const rb = await describeResult(b.result.current.parseMsg(textFrame(OWN + '>OE1ABC-2', 'echo{9')));
        expect({ ra, rb }).toMatchSnapshot();
    });
});
