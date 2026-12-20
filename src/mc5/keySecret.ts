// Where the own private key is kept: the encrypted secrets database of the phone, nowhere else. Without it there is no own
// key. The browser has no such place; a development build keeps a test key in the local storage of the page.
import { Capacitor } from "@capacitor/core";
import DatabaseService from "../DBservices/DataBaseService";
import SecretStore from "../DBservices/SecretStore";
import type { SecretBackend } from "./keyService";

const DEV_KEY = "mc5key-dev-only";

export function keySecret(native = Capacitor.isNativePlatform(), dev: boolean = import.meta.env.DEV): SecretBackend {
  if (native) {
    return {
      read: async () => {
        await SecretStore.whenSetup();
        // a store that comes back in the middle of a run: what was saved in plaintext meanwhile is newer
        if (!(await SecretStore.available()) && await SecretStore.retrySetup()) await DatabaseService.migrateSecretsToStore();
        return SecretStore.read("mc5key", "own");
      },
      write: (value) => SecretStore.put("mc5key", "own", value),
    };
  }
  if (dev) {
    return {
      read: async () => localStorage.getItem(DEV_KEY),
      write: async (value) => { localStorage.setItem(DEV_KEY, value); return true; },
    };
  }
  return { read: () => Promise.reject(new Error("no place for a private key")), write: async () => false };
}
