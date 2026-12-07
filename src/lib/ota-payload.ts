import {
  DEFAULT_BOARD_NAME,
  DEFAULT_FIRMWARE_VERSION,
  DEFAULT_LANGUAGE,
} from "./xiaozhi-types";

export interface OtaIdentityInput {
  deviceId: string;
  clientId: string;
  boardName?: string;
  firmwareVersion?: string;
  language?: string;
}

/**
 * Builds the exact HTTP headers expected by XiaoZhi OTA & Activation endpoints
 * (see main/ota.cc Ota::SetupHttp and docs/ota.md section 2.1).
 */
export function buildOtaHeaders(input: OtaIdentityInput): Record<string, string> {
  const boardName = (input.boardName || DEFAULT_BOARD_NAME).trim();
  const firmwareVersion = (input.firmwareVersion || DEFAULT_FIRMWARE_VERSION).trim();
  const language = (input.language || DEFAULT_LANGUAGE).trim();

  return {
    "Activation-Version": "1",
    "Device-Id": input.deviceId.trim().toLowerCase(),
    "Client-Id": input.clientId.trim(),
    "User-Agent": `${boardName}/${firmwareVersion}`,
    "Accept-Language": language,
    "Content-Type": "application/json",
  };
}

/**
 * Builds the OTA v2 system info JSON body matching main/boards/common/board.cc
 * and main/ota.cc (including protocol.features).
 */
export function buildOtaRequestBody(input: OtaIdentityInput): Record<string, unknown> {
  const boardName = (input.boardName || DEFAULT_BOARD_NAME).trim();
  const firmwareVersion = (input.firmwareVersion || DEFAULT_FIRMWARE_VERSION).trim();
  const language = (input.language || DEFAULT_LANGUAGE).trim();
  const mac = input.deviceId.trim().toLowerCase();
  const uuid = input.clientId.trim();

  return {
    version: 2,
    language,
    flash_size: 16777216,
    minimum_free_heap_size: "8388608",
    mac_address: mac,
    uuid,
    chip_model_name: "esp32s3",
    chip_info: {
      model: 9,
      cores: 2,
      revision: 2,
      features: 18,
    },
    application: {
      name: "xiaozhi",
      version: firmwareVersion,
      compile_time: "Dec 07 2026T00:00:00Z",
      idf_version: "v6.1.0",
      elf_sha256: "0000000000000000000000000000000000000000000000000000000000000000",
    },
    partition_table: [
      { label: "nvs", type: 1, subtype: 2, address: 36864, size: 16384 },
      { label: "ota_0", type: 0, subtype: 16, address: 131072, size: 4128768 },
    ],
    ota: {
      label: "ota_0",
    },
    display: {
      monochrome: false,
      width: 1280,
      height: 720,
    },
    board: {
      type: "wifi",
      name: boardName,
      manufacturer: "xiaozhi-web",
      ssid: "WebBrowser",
      rssi: -45,
      channel: 1,
      ip: "127.0.0.1",
      mac,
    },
    protocol: {
      features: {
        mcp: true,
        mcp_20260728: true,
        udp_probe: false,
        aec: false,
        glyph_push: false,
      },
    },
  };
}

export function buildActivationUrl(otaUrl: string): string {
  const trimmed = otaUrl.trim();
  return trimmed.endsWith("/") ? `${trimmed}activate` : `${trimmed}/activate`;
}
