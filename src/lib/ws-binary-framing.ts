import type { ProtocolVersion } from "./xiaozhi-types";

const BP2_HEADER_SIZE = 16;
const BP3_HEADER_SIZE = 4;

/**
 * Encodes an Opus packet into XiaoZhi WebSocket Binary Protocol v1, v2, or v3
 * matching main/protocols/websocket_protocol.cc SendAudio().
 */
export function encodeBinaryAudioFrame(
  version: ProtocolVersion,
  opusPayload: Buffer,
  timestampMs = 0
): Buffer {
  if (version === 2) {
    const out = Buffer.allocUnsafe(BP2_HEADER_SIZE + opusPayload.length);
    out.writeUInt16BE(2, 0); // version
    out.writeUInt16BE(0, 2); // type: 0 = OPUS
    out.writeUInt32BE(0, 4); // reserved
    out.writeUInt32BE(timestampMs >>> 0, 8);
    out.writeUInt32BE(opusPayload.length >>> 0, 12);
    opusPayload.copy(out, BP2_HEADER_SIZE);
    return out;
  }

  if (version === 3) {
    const out = Buffer.allocUnsafe(BP3_HEADER_SIZE + opusPayload.length);
    out.writeUInt8(0, 0); // type: 0 = OPUS
    out.writeUInt8(0, 1); // reserved
    out.writeUInt16BE(opusPayload.length & 0xffff, 2);
    opusPayload.copy(out, BP3_HEADER_SIZE);
    return out;
  }

  // Version 1: raw Opus frame
  return opusPayload;
}

export interface DecodedBinaryAudioFrame {
  type: number;
  timestamp: number;
  payload: Buffer;
}

/**
 * Decodes an incoming XiaoZhi WebSocket binary frame (v1, v2, or v3)
 * matching main/protocols/websocket_protocol.cc OnData().
 */
export function decodeBinaryAudioFrame(
  version: ProtocolVersion,
  data: Buffer
): DecodedBinaryAudioFrame | null {
  if (version === 2) {
    if (data.length < BP2_HEADER_SIZE) return null;
    const type = data.readUInt16BE(2);
    const timestamp = data.readUInt32BE(8);
    const payloadSize = data.readUInt32BE(12);
    if (BP2_HEADER_SIZE + payloadSize > data.length) return null;
    return {
      type,
      timestamp,
      payload: data.subarray(BP2_HEADER_SIZE, BP2_HEADER_SIZE + payloadSize),
    };
  }

  if (version === 3) {
    if (data.length < BP3_HEADER_SIZE) return null;
    const type = data.readUInt8(0);
    const payloadSize = data.readUInt16BE(2);
    if (BP3_HEADER_SIZE + payloadSize > data.length) return null;
    return {
      type,
      timestamp: 0,
      payload: data.subarray(BP3_HEADER_SIZE, BP3_HEADER_SIZE + payloadSize),
    };
  }

  return {
    type: 0,
    timestamp: 0,
    payload: data,
  };
}
