// The slice of the renderer-side SmartSpectraSDK this app depends on.
// Both the real SDK and the SIMULATED SIGNAL mock satisfy it, so the rest of
// the app runs the same code in both modes.

import { SmartSpectraSDK, breathingMetrics, MetricType } from '@smartspectra/node-sdk/renderer';
import { MockSource } from './mock-source';

export interface VitalsSource {
  on(event: 'processingStatus', cb: (status: number) => void): this;
  on(event: 'validationStatus', cb: (code: number, timestampUs: number, hint: string) => void): this;
  on(event: 'metrics', cb: (buf: Uint8Array, timestampUs: number) => void): this;
  on(event: 'error', cb: (code: number, message: string, retryable: boolean) => void): this;
  useMediaStream(stream: MediaStream): this;
  start(): Promise<void>;
  stop(): Promise<void>;
  destroy(): void;
}

export function createSource(mode: 'real' | 'mock', apiKey: string, mockRate: number): VitalsSource {
  if (mode === 'mock') return new MockSource({ breathsPerMinute: mockRate });
  return new SmartSpectraSDK({
    apiKey,
    requestedMetrics: [...breathingMetrics, MetricType.PULSE_RATE],
    enableTelemetry: false,
  }) as unknown as VitalsSource;
}
