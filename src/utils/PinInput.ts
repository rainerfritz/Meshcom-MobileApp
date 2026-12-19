// GPIO pin as typed: a whole number from 0 to max. Empty, a decimal, text or a sign give null
// (a plain unary plus would turn "" into pin 0 and "1.5" into a pin the node cannot take)

export const parsePin = (text: unknown, max: number): number | null => {
  const t = String(text ?? "").trim();
  if (!/^\d{1,2}$/.test(t)) return null;
  const pin = +t;
  return pin <= max ? pin : null;
};

// RAK4631: the firmware refuses onewire pins up to 2 (command_functions.cpp, "onewire gpio")
export const RAK_ONEWIRE_PIN_MIN = 3;
