/**
 * ShadowScribe — Web Worker Thread
 *
 * Responsibilities:
 * 1. Load the Whisper model via @huggingface/transformers with WebGPU device
 * 2. Report model download progress (0-100%) to main thread
 * 3. Accept Float32Array audio chunks at 16kHz mono
 * 4. Execute speech-to-text inference
 * 5. Return transcription results to main thread
 */

import { pipeline, env } from '@huggingface/transformers';

// Configure transformers.js for fully local operation
env.allowLocalModels = false;
env.useBrowserCache = true;

// Pipeline singleton
let transcriber = null;
let isModelLoading = false;

/**
 * Initialize the Whisper automatic-speech-recognition pipeline
 * Uses WebGPU with WASM fallback
 */
async function initializePipeline() {
  if (transcriber) return transcriber;
  if (isModelLoading) return null;

  isModelLoading = true;

  self.postMessage({
    type: 'status',
    status: 'loading',
    message: 'Initializing Whisper model pipeline...',
  });

  try {
    // Determine optimal device — prefer WebGPU, fallback to WASM
    let device = 'wasm';
    let dtype = 'q8';

    try {
      if (typeof navigator !== 'undefined' && navigator.gpu) {
        const adapter = await navigator.gpu.requestAdapter();
        if (adapter) {
          device = 'webgpu';
          dtype = 'fp32';
          self.postMessage({
            type: 'status',
            status: 'loading',
            message: 'WebGPU device detected — GPU acceleration enabled.',
          });
        }
      }
    } catch (gpuError) {
      console.warn('WebGPU not available, falling back to WASM:', gpuError);
      self.postMessage({
        type: 'status',
        status: 'loading',
        message: 'WebGPU unavailable — using optimized WASM backend.',
      });
    }

    transcriber = await pipeline(
      'automatic-speech-recognition',
      'onnx-community/whisper-tiny.en',
      {
        device: device,
        dtype: dtype,
        progress_callback: (progress) => {
          if (progress.status === 'progress') {
            const percent = Math.round((progress.loaded / progress.total) * 100);
            self.postMessage({
              type: 'download-progress',
              progress: percent,
              file: progress.file || 'model',
              loaded: progress.loaded,
              total: progress.total,
            });
          } else if (progress.status === 'done') {
            self.postMessage({
              type: 'download-progress',
              progress: 100,
              file: progress.file || 'model',
              message: `Loaded: ${progress.file || 'component'}`,
            });
          } else if (progress.status === 'ready') {
            self.postMessage({
              type: 'status',
              status: 'ready',
              message: 'Model loaded and ready for inference.',
            });
          }
        },
      }
    );

    isModelLoading = false;

    self.postMessage({
      type: 'status',
      status: 'ready',
      message: `Model loaded successfully on ${device.toUpperCase()} device.`,
      device: device,
    });

    return transcriber;
  } catch (error) {
    isModelLoading = false;
    self.postMessage({
      type: 'error',
      error: `Failed to initialize pipeline: ${error.message}`,
    });
    console.error('Pipeline initialization error:', error);
    return null;
  }
}

/**
 * Run transcription inference on audio data
 */
async function transcribeAudio(audioData) {
  if (!transcriber) {
    self.postMessage({
      type: 'error',
      error: 'Pipeline not initialized. Please wait for model loading.',
    });
    return;
  }

  self.postMessage({
    type: 'status',
    status: 'transcribing',
    message: 'Running local inference...',
  });

  const startTime = performance.now();

  try {
    // Execute inference with Whisper
    const result = await transcriber(audioData, {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: true,
      generation_config: {
        repetition_penalty: 1.2,
        no_repeat_ngram_size: 2,
      },
    });

    const endTime = performance.now();
    const inferenceTime = ((endTime - startTime) / 1000).toFixed(2);

    self.postMessage({
      type: 'transcription-result',
      result: result,
      inferenceTime: inferenceTime,
      audioLength: (audioData.length / 16000).toFixed(2),
    });

    self.postMessage({
      type: 'status',
      status: 'complete',
      message: `Transcription complete in ${inferenceTime}s`,
    });
  } catch (error) {
    self.postMessage({
      type: 'error',
      error: `Transcription failed: ${error.message}`,
    });
    console.error('Transcription error:', error);
  }
}

/**
 * Message handler — Main thread communication protocol
 */
self.onmessage = async (event) => {
  const { type, audio } = event.data;

  switch (type) {
    case 'load-model':
      await initializePipeline();
      break;

    case 'transcribe':
      // Ensure pipeline is ready
      if (!transcriber) {
        await initializePipeline();
      }

      if (transcriber && audio) {
        // Convert transferred ArrayBuffer back to Float32Array if needed
        let audioFloat32;
        if (audio instanceof Float32Array) {
          audioFloat32 = audio;
        } else if (audio instanceof ArrayBuffer) {
          audioFloat32 = new Float32Array(audio);
        } else {
          self.postMessage({
            type: 'error',
            error: 'Invalid audio data format. Expected Float32Array.',
          });
          return;
        }

        await transcribeAudio(audioFloat32);
      } else {
        self.postMessage({
          type: 'error',
          error: 'No audio data received or pipeline not ready.',
        });
      }
      break;

    default:
      console.warn('Worker received unknown message type:', type);
  }
};

// Signal worker is alive
self.postMessage({
  type: 'status',
  status: 'initialized',
  message: 'Worker thread online. Ready to load model.',
});
