import { encodeFloat32ChunksTo16kMonoWav } from '../viewmodels/wav-encoder.state.ts'

export interface MicRecordingHandle {
	stop: () => Promise<Blob>
}

export async function startMicWavRecording(): Promise<MicRecordingHandle> {
	if (!navigator.mediaDevices?.getUserMedia) {
		throw new Error('Microphone recording requires HTTPS and browser MediaDevices support.')
	}
	const stream = await navigator.mediaDevices.getUserMedia({
		audio: {
			channelCount: 1,
			echoCancellation: true,
			noiseSuppression: true,
		},
	})
	const audioCtx = new AudioContext()
	const source = audioCtx.createMediaStreamSource(stream)
	const processor = audioCtx.createScriptProcessor(4096, 1, 1)
	const chunks: Float32Array[] = []

	processor.onaudioprocess = (ev) => {
		const channel = ev.inputBuffer.getChannelData(0)
		chunks.push(new Float32Array(channel))
	}

	source.connect(processor)
	processor.connect(audioCtx.destination)

	return {
		async stop(): Promise<Blob> {
			processor.disconnect()
			source.disconnect()
			for (const track of stream.getTracks()) {
				track.stop()
			}
			const sampleRate = audioCtx.sampleRate
			await audioCtx.close()
			const wav = encodeFloat32ChunksTo16kMonoWav(chunks, sampleRate)
			const copy = new Uint8Array(wav.byteLength)
			copy.set(wav)
			return new Blob([copy], { type: 'audio/wav' })
		},
	}
}
