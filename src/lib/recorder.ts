import * as Tone from 'tone';

export interface MicRecordingResult {
    url: string;
    mimeType: string;
    durationSeconds: number;
}

export interface MicStartOptions {
    deviceId?: string | null;
    gain?: number;
    monitor?: boolean;
}

export interface AudioInputDevice {
    deviceId: string;
    label: string;
}

export async function listAudioInputDevices(): Promise<AudioInputDevice[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
        .filter(device => device.kind === 'audioinput')
        .map((device, index) => ({
            deviceId: device.deviceId,
            label: device.label || `Microphone ${index + 1}`,
        }));
}

export class MicRecorder {
    mediaRecorder: MediaRecorder | null = null;
    chunks: Blob[] = [];
    userMedia: Tone.UserMedia | null = null;
    inputGain: Tone.Gain | null = null;
    monitorGain: Tone.Gain | null = null;
    meter: Tone.Meter | null = null;
    destination: MediaStreamAudioDestinationNode | null = null;
    startedAt = 0;
    isMonitoring = false;

    async prepare(options: MicStartOptions = {}) {
        await this.teardown();
        const userMedia = new Tone.UserMedia();
        try {
            if (options.deviceId) await userMedia.open(options.deviceId);
            else await userMedia.open();
        } catch (error) {
            userMedia.dispose();
            throw error;
        }
        this.userMedia = userMedia;
        const gainValue = Math.max(0, Math.min(4, Number.isFinite(options.gain) ? options.gain! : 1));
        this.inputGain = new Tone.Gain(gainValue);
        this.destination = Tone.context.createMediaStreamDestination();
        this.meter = new Tone.Meter({ normalRange: true, smoothing: 0.8 });
        this.userMedia.connect(this.inputGain);
        this.inputGain.connect(this.destination);
        this.inputGain.connect(this.meter);
        if (options.monitor) {
            this.monitorGain = new Tone.Gain(1).toDestination();
            this.inputGain.connect(this.monitorGain);
            this.isMonitoring = true;
        }
    }

    beginCapture() {
        if (!this.destination) throw new Error('Microphone was not prepared');
        this.mediaRecorder = new MediaRecorder(this.destination.stream);
        this.chunks = [];
        this.startedAt = performance.now();
        this.mediaRecorder.ondataavailable = (event) => {
            if (event.data.size > 0) this.chunks.push(event.data);
        };
        this.mediaRecorder.start();
    }

    async start(options: MicStartOptions = {}) {
        await this.prepare(options);
        this.beginCapture();
    }

    setMonitor(enabled: boolean) {
        if (!this.inputGain) return;
        if (enabled && !this.monitorGain) {
            this.monitorGain = new Tone.Gain(1).toDestination();
            this.inputGain.connect(this.monitorGain);
            this.isMonitoring = true;
        } else if (!enabled && this.monitorGain) {
            this.inputGain.disconnect(this.monitorGain);
            this.monitorGain.dispose();
            this.monitorGain = null;
            this.isMonitoring = false;
        }
    }

    setGain(gain: number) {
        if (this.inputGain) this.inputGain.gain.rampTo(Math.max(0, Math.min(4, gain)), 0.05);
    }

    // Linear input level 0..1 from the pre-destination meter.
    getLevel(): number {
        if (!this.meter) return 0;
        const raw = this.meter.getValue();
        const value = Array.isArray(raw) ? raw[0] : raw;
        if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
        return Math.max(0, Math.min(1, value));
    }

    async stop(): Promise<MicRecordingResult | null> {
        return new Promise((resolve) => {
            const finalize = async (result: MicRecordingResult | null) => {
                await this.teardown();
                resolve(result);
            };
            if (!this.mediaRecorder || this.mediaRecorder.state === 'inactive') {
                void finalize(null);
                return;
            }
            this.mediaRecorder.onstop = () => {
                const mimeType = this.mediaRecorder?.mimeType || 'audio/webm';
                const blob = new Blob(this.chunks, { type: mimeType });
                const url = URL.createObjectURL(blob);
                const durationSeconds = Math.max(0.01, (performance.now() - this.startedAt) / 1000);
                void finalize({ url, mimeType, durationSeconds });
            };
            this.mediaRecorder.stop();
        });
    }

    async teardown() {
        try {
            if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
                this.mediaRecorder.onstop = null;
                this.mediaRecorder.stop();
            }
        } catch {
            // MediaRecorder may already be torn down.
        }
        this.mediaRecorder = null;
        this.chunks = [];
        try {
            this.userMedia?.disconnect();
            this.inputGain?.disconnect();
            this.meter?.disconnect();
            this.monitorGain?.disconnect();
        } catch {
            // best-effort disconnect
        }
        this.meter?.dispose();
        this.meter = null;
        this.monitorGain?.dispose();
        this.monitorGain = null;
        this.inputGain?.dispose();
        this.inputGain = null;
        if (this.userMedia) {
            try { await this.userMedia.close(); } catch { /* ignore */ }
            this.userMedia.dispose();
        }
        this.userMedia = null;
        if (this.destination) {
            this.destination.stream.getTracks().forEach(track => track.stop());
            this.destination = null;
        }
        this.isMonitoring = false;
    }
}
