// The node answers --showi2c with one string of entries "[I2C-<bus>]...<text>".
// The line breaks of the serial output do not reach the phone, so we split at the entry prefix.
export const formatI2cScan = (raw: string): string => {
    // [text before first prefix, bus, text, bus, text, ...]
    const parts = raw.split(/\[I2C-(\w+)\]\.\.\./);
    const buses = new Map<string, string[]>();

    for (let i = 1; i < parts.length; i += 2) {
        const bus = parts[i];
        const text = (parts[i + 1] ?? "").trim();
        const lines = buses.get(bus) ?? [];
        buses.set(bus, lines);

        if (text === "" || text === "start") continue;
        // two spaces between address and device name
        lines.push(text.replace(/^(0x[0-9A-Fa-f]{2}) +/, "$1  "));
    }

    if (buses.size === 0) return raw.trim();

    // bus "X" is not a bus, the firmware uses it for "no devices found"
    const noDevices = buses.get("X");
    if (noDevices) return noDevices.join("\n");

    return Array.from(buses, ([bus, lines]) =>
        [`Bus ${bus}`, ...(lines.length ? lines : ["no devices"])].join("\n")
    ).join("\n\n");
};
