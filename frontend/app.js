import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin } from '@pixiv/three-vrm';

// Global variables
let scene, camera, renderer, orbitControls;
let currentVRM = null;
let clock = new THREE.Clock();

// Connection states
let socket = null;
const wsProtocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
const wsUrl = `${wsProtocol}://${window.location.host}/api/ws`;

// UI Elements
const statusIndicator = document.getElementById('statusIndicator');
const statusText = document.getElementById('statusText');
const emotionTag = document.getElementById('emotionTag');
const loadingOverlay = document.getElementById('loadingOverlay');
const chatHistory = document.getElementById('chatHistory');
const micBtn = document.getElementById('micBtn');
const textInput = document.getElementById('textInput');
const sendBtn = document.getElementById('sendBtn');
const resetCamBtn = document.getElementById('resetCamBtn');
const blinkToggleBtn = document.getElementById('blinkToggle');
const audioHelperText = document.getElementById('audioHelperText');
const visualizerWave = document.getElementById('visualizerWave');

// State flags
let autoBlink = true;
let isRecording = false;
let isSpeaking = false;
let mediaRecorder = null;
let audioChunks = [];
let audioContext = null;
let audioAnalyser = null;
let currentAudioSource = null;

// Target expressions and blend shapes for smoothing/easing
const currentExpressions = {
    happy: 0,
    sad: 0,
    angry: 0,
    surprised: 0,
    neutral: 1
};
const targetExpressions = {
    happy: 0,
    sad: 0,
    angry: 0,
    surprised: 0,
    neutral: 1
};

// Blinking logic variables
let blinkTimer = 0;
let blinkDuration = 0.15; // seconds
let blinkState = 'open'; // 'open', 'closing', 'opening'
let nextBlinkTime = Math.random() * 3 + 2; // seconds

// Mouse movement tracking for head look-at
const mouse = { x: 0, y: 0 };
const targetHeadRotation = { x: 0, y: 0 };

// Initialize App
function init() {
    init3D();
    initWebSockets();
    initEventListeners();
}

// Initialize Three.js Scene
function init3D() {
    const canvas = document.getElementById('avatarCanvas');
    const container = document.querySelector('.avatar-section');
    
    // Scene setup
    scene = new THREE.Scene();
    
    // Camera setup
    camera = new THREE.PerspectiveCamera(30, container.clientWidth / container.clientHeight, 0.1, 20.0);
    camera.position.set(0, 1.4, 1.25); // Close head shot position
    
    // Renderer setup
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // OrbitControls
    orbitControls = new OrbitControls(camera, renderer.domElement);
    orbitControls.screenSpacePanning = true;
    orbitControls.target.set(0.0, 1.4, 0.0);
    orbitControls.enableDamping = true;
    orbitControls.dampingFactor = 0.05;
    orbitControls.minDistance = 0.5;
    orbitControls.maxDistance = 5.0;
    orbitControls.maxPolarAngle = Math.PI / 2; // don't go below floor
    
    // Lighting
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.65);
    scene.add(ambientLight);
    
    const directionalLight = new THREE.DirectionalLight(0xffffff, 0.85);
    directionalLight.position.set(1, 2.5, 1.5);
    directionalLight.castShadow = true;
    directionalLight.shadow.mapSize.width = 2048;
    directionalLight.shadow.mapSize.height = 2048;
    directionalLight.shadow.camera.near = 0.5;
    directionalLight.shadow.camera.far = 10;
    scene.add(directionalLight);

    const backLight = new THREE.DirectionalLight(0xdbeafe, 0.4); // soft blue rim light
    backLight.position.set(-1.5, 1.5, -2);
    scene.add(backLight);
    
    // Load VRM model
    const loader = new GLTFLoader();
    loader.register((parser) => {
        return new VRMLoaderPlugin(parser);
    });
    
    loader.load(
        'assets/avatar.vrm',
        (gltf) => {
            const vrm = gltf.userData.vrm;
            currentVRM = vrm;
            
            // Disable frustum culling to prevent glitchy pops
            vrm.scene.traverse((obj) => {
                obj.frustumCulled = false;
                if (obj.isMesh) {
                    obj.castShadow = true;
                    obj.receiveShadow = true;
                }
            });
            
            scene.add(vrm.scene);
            
            // Setup default position
            vrm.scene.rotation.y = Math.PI; // Face towards camera (VRM models are -Z forward)
            
            // Set look-at target to camera
            if (vrm.lookAt) {
                vrm.lookAt.target = camera;
            }
            
            // Hide loading indicator
            loadingOverlay.classList.add('hidden');
            
            // Start render loop
            animate();
        },
        (progress) => {
            if (!progress.total) return;
            const pct = Math.round(100.0 * (progress.loaded / progress.total));
            console.log(`Loading VRM: ${pct}%`);
        },
        (error) => {
            console.error('Failed to load VRM:', error);
            loadingOverlay.querySelector('p').innerText = 'Failed to load Sakura VRM Avatar.';
        }
    );
    
    // Handle Window Resize
    window.addEventListener('resize', onWindowResize);
}

// Resize Canvas
function onWindowResize() {
    const container = document.querySelector('.avatar-section');
    if (!container || !camera || !renderer || container.clientHeight === 0) return;
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
}

// Track mouse movement inside the avatar section to tilt neck
document.querySelector('.avatar-section').addEventListener('mousemove', (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    // Map mouse position to -1 to 1 range
    mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    
    // Calculate target angles for neck tilt (max 15 degrees)
    targetHeadRotation.y = mouse.x * 0.25;
    targetHeadRotation.x = mouse.y * 0.15;
});

// Render loop
function animate() {
    requestAnimationFrame(animate);
    
    const delta = clock.getDelta();
    const time = clock.getElapsedTime();
    
    if (currentVRM) {
        // Update VRM (Constraints, physics bones, etc.)
        currentVRM.update(delta);
        
        // Easing expression values for smooth emotional transition
        easeExpressions(delta);
        
        // Auto Idle sway/breathing
        applyIdleAnimations(time);
        
        // Tilt head toward mouse pointer smoothly
        applyHeadTracking(delta);
        
        // Auto Blinking
        if (autoBlink) {
            applyBlinking(delta);
        }
        
        // Realtime Lip Sync based on audio volume
        if (isSpeaking) {
            applyLipSync();
        }
        
        // Commit expressions changes to mesh
        if (currentVRM.expressionManager) {
            currentVRM.expressionManager.update();
        }
    }
    
    // Update Orbit controls
    orbitControls.update();
    
    renderer.render(scene, camera);
}

// Ease expression changes for fluid animation
function easeExpressions(delta) {
    if (!currentVRM || !currentVRM.expressionManager) return;
    const speed = 6.0; // speed of change
    
    for (const key in targetExpressions) {
        currentExpressions[key] = THREE.MathUtils.lerp(
            currentExpressions[key],
            targetExpressions[key],
            speed * delta
        );
        // Set values inside VRM expression manager
        // In three-vrm, standard expression names are happy, sad, angry, relaxed, surprised
        currentVRM.expressionManager.setValue(key, currentExpressions[key]);
    }
}

// Smooth neck tracking towards mouse target
function applyHeadTracking(delta) {
    if (!currentVRM || !currentVRM.humanoid) return;
    const neck = currentVRM.humanoid.getNormalizedBoneNode('neck');
    
    if (neck) {
        // Smoothly interpolate current rotation to target rotation
        neck.rotation.y = THREE.MathUtils.lerp(neck.rotation.y, targetHeadRotation.y, 4.0 * delta);
        neck.rotation.x = THREE.MathUtils.lerp(neck.rotation.x, -targetHeadRotation.x, 4.0 * delta);
    }
}

// Spine Breathing Animation
function applyIdleAnimations(time) {
    if (!currentVRM || !currentVRM.humanoid) return;
    const spine = currentVRM.humanoid.getNormalizedBoneNode('spine');
    const chest = currentVRM.humanoid.getNormalizedBoneNode('chest');
    
    // Spine breathing movement
    if (spine) {
        spine.rotation.z = Math.sin(time * 1.5) * 0.005;
    }
    if (chest) {
        chest.rotation.x = (Math.sin(time * 2.0) + 1.0) * 0.003;
    }
}

// Eye Blink Machine
function applyBlinking(delta) {
    if (!currentVRM || !currentVRM.expressionManager) return;
    
    blinkTimer += delta;
    
    if (blinkState === 'open') {
        if (blinkTimer >= nextBlinkTime) {
            blinkState = 'closing';
            blinkTimer = 0;
        }
    } else if (blinkState === 'closing') {
        const val = Math.min(blinkTimer / blinkDuration, 1.0);
        // Apply to left and right blink shapes
        currentVRM.expressionManager.setValue('blinkLeft', val);
        currentVRM.expressionManager.setValue('blinkRight', val);
        
        if (val >= 1.0) {
            blinkState = 'opening';
            blinkTimer = 0;
        }
    } else if (blinkState === 'opening') {
        const val = 1.0 - Math.min(blinkTimer / blinkDuration, 1.0);
        currentVRM.expressionManager.setValue('blinkLeft', val);
        currentVRM.expressionManager.setValue('blinkRight', val);
        
        if (val <= 0.0) {
            blinkState = 'open';
            blinkTimer = 0;
            nextBlinkTime = Math.random() * 4 + 1.5; // Next blink in 1.5 to 5.5s
        }
    }
}

// Set target emotion
function setEmotion(emotion) {
    // Reset targets
    for (const key in targetExpressions) {
        targetExpressions[key] = 0;
    }
    
    // Set target
    if (emotion in targetExpressions) {
        targetExpressions[emotion] = 1.0;
    } else {
        targetExpressions.neutral = 1.0;
    }
    
    // Update text tag
    emotionTag.innerText = emotion;
    
    // Update emotion tag glow color based on mood
    emotionTag.style.borderColor = `var(--border-color)`;
    emotionTag.style.boxShadow = 'none';
    if (emotion === 'happy') {
        emotionTag.style.borderColor = 'var(--primary)';
        emotionTag.style.boxShadow = '0 0 10px var(--primary-glow)';
    } else if (emotion === 'angry') {
        emotionTag.style.borderColor = 'var(--danger)';
        emotionTag.style.boxShadow = '0 0 10px rgba(239, 68, 68, 0.4)';
    } else if (emotion === 'sad') {
        emotionTag.style.borderColor = 'var(--secondary)';
        emotionTag.style.boxShadow = '0 0 10px var(--secondary-glow)';
    } else if (emotion === 'surprised') {
        emotionTag.style.borderColor = 'var(--accent)';
        emotionTag.style.boxShadow = '0 0 10px rgba(6, 182, 212, 0.4)';
    }
}

// Audio Decibel to blendShape 'aa' (mouth opening)
function applyLipSync() {
    if (!audioAnalyser || !currentVRM || !currentVRM.expressionManager) return;
    
    const dataArray = new Uint8Array(audioAnalyser.frequencyBinCount);
    audioAnalyser.getByteFrequencyData(dataArray);
    
    let sum = 0;
    for (let i = 0; i < dataArray.length; i++) {
        sum += dataArray[i];
    }
    const average = sum / dataArray.length;
    
    // Scale the amplitude to set target mouth opening
    const volume = average / 255.0; // 0 to 1
    const aaValue = Math.min(volume * 3.5, 1.0); // Boost mouth open coefficient
    
    // Set 'aa' (ah) mouth shape
    currentVRM.expressionManager.setValue('aa', aaValue);
}

// WebSocket Connection Handlers
function initWebSockets() {
    socket = new WebSocket(wsUrl);
    
    socket.onopen = () => {
        console.log("WebSocket connection established");
        updateStatusIndicator('connected');
        enableInputs(true);
    };
    
    socket.onclose = () => {
        console.log("WebSocket disconnected. Retrying in 3 seconds...");
        updateStatusIndicator('disconnected');
        enableInputs(false);
        setTimeout(initWebSockets, 3000);
    };
    
    socket.onerror = (error) => {
        console.error("WebSocket error:", error);
    };
    
    socket.onmessage = async (event) => {
        let data;
        try {
            data = JSON.parse(event.data);
        } catch (error) {
            console.error("Invalid server message:", event.data, error);
            addChatBubble('assistant', 'I received a broken server message. Please try again.');
            updateStatusIndicator('connected');
            return;
        }
        
        switch (data.type) {
            case 'status':
                updateStatusIndicator(data.content);
                break;
                
            case 'transcript':
                // Transcribed user speech
                addChatBubble('user', data.content);
                break;
                
            case 'response':
                // Sakura text response
                addChatBubble('assistant', data.text || 'I am not sure what to say yet.');
                setEmotion(data.emotion || 'neutral');
                
                // Sakura base64 audio response
                if (data.audio) {
                    const played = await playVoiceAudio(data.audio);
                    if (!played) {
                        speakTextFallback(data.text || '');
                    }
                } else {
                    // Fallback to local browser Speech Synthesis if Fish Audio balance is empty
                    speakTextFallback(data.text || '');
                }
                break;

            case 'error':
                addChatBubble('assistant', data.content || 'Something went wrong. Please try again.');
                updateStatusIndicator('connected');
                break;
                
            case 'pong':
                console.log("Heartbeat received");
                break;

            default:
                console.warn("Unknown server message type:", data.type);
        }
    };
}

// Keep connection alive
setInterval(() => {
    if (socket && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'ping' }));
    }
}, 30000);

// Status indicator updater
function updateStatusIndicator(state) {
    statusIndicator.className = 'status-indicator';
    
    if (state === 'connected') {
        statusIndicator.classList.add('connected');
        statusText.innerText = 'Connected';
        audioHelperText.innerText = 'Click mic to speak';
        visualizerWave.classList.remove('active');
    } else if (state === 'disconnected') {
        statusIndicator.classList.add('disconnected');
        statusText.innerText = 'Offline';
        audioHelperText.innerText = 'Reconnecting backend...';
    } else if (state === 'transcribing') {
        statusIndicator.classList.add('thinking');
        statusText.innerText = 'Transcribing...';
        audioHelperText.innerText = 'Sakura is listening...';
    } else if (state === 'thinking') {
        statusIndicator.classList.add('thinking');
        statusText.innerText = 'Thinking...';
        audioHelperText.innerText = 'Sakura is writing a reply...';
    } else if (state === 'speaking') {
        statusIndicator.classList.add('speaking');
        statusText.innerText = 'Speaking...';
        audioHelperText.innerText = 'Sakura is speaking...';
        visualizerWave.classList.add('active');
    }
}

// Enable/Disable UI Elements
function enableInputs(enable) {
    micBtn.disabled = !enable;
    textInput.disabled = !enable;
    sendBtn.disabled = !enable;
}

// Convert base64 voice bytes to sound
function base64ToArrayBuffer(base64) {
    const binaryString = window.atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes.buffer;
}

// Play decoded audio bytes
async function playVoiceAudio(base64Audio) {
    try {
        if (!audioContext) {
            audioContext = new (window.AudioContext || window.webkitAudioContext)();
        }
        
        // Resume AudioContext if suspended (browser security)
        if (audioContext.state === 'suspended') {
            await audioContext.resume();
        }
        
        // Stop current audio if playing
        if (currentAudioSource) {
            try { currentAudioSource.stop(); } catch(e) {}
        }
        
        const arrayBuffer = base64ToArrayBuffer(base64Audio);
        const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
        
        currentAudioSource = audioContext.createBufferSource();
        currentAudioSource.buffer = audioBuffer;
        
        // Setup analyser for mouth shapes
        if (!audioAnalyser) {
            audioAnalyser = audioContext.createAnalyser();
            audioAnalyser.fftSize = 128;
        }
        
        currentAudioSource.connect(audioAnalyser);
        audioAnalyser.connect(audioContext.destination);
        
        isSpeaking = true;
        updateStatusIndicator('speaking');
        currentAudioSource.start(0);
        
        currentAudioSource.onended = () => {
            isSpeaking = false;
            updateStatusIndicator('connected');
            if (currentVRM && currentVRM.expressionManager) {
                currentVRM.expressionManager.setValue('aa', 0); // close mouth
            }
        };
        return true;
    } catch (e) {
        console.error("Audio playback error:", e);
        isSpeaking = false;
        updateStatusIndicator('connected');
        return false;
    }
}

// Speak text using local browser SpeechSynthesis (TTS Fallback)
function speakTextFallback(text) {
    if ('speechSynthesis' in window) {
        // Cancel any current speaking
        window.speechSynthesis.cancel();
        
        const utterance = new SpeechSynthesisUtterance(text);
        const voices = window.speechSynthesis.getVoices();
        
        // Find a cute female English voice (like Zira, Google US English, Natural, etc.)
        let selectedVoice = voices.find(v => v.name.includes('Google US English') || v.name.includes('Female') || v.name.includes('Zira') || v.name.includes('Natural'));
        if (!selectedVoice && voices.length > 0) {
            selectedVoice = voices.find(v => v.lang.startsWith('en')) || voices[0];
        }
        
        if (selectedVoice) {
            utterance.voice = selectedVoice;
        }
        
        utterance.pitch = 1.35; // Cute pitch
        utterance.rate = 1.05; // Conversational speed
        
        isSpeaking = true;
        updateStatusIndicator('speaking');
        
        // Mouth animation helper
        let flap = true;
        const flapInterval = setInterval(() => {
            if (!isSpeaking) {
                clearInterval(flapInterval);
                return;
            }
            if (currentVRM && currentVRM.expressionManager) {
                currentVRM.expressionManager.setValue('aa', flap ? 0.65 : 0.05);
                flap = !flap;
            }
        }, 110);
        
        utterance.onend = () => {
            isSpeaking = false;
            updateStatusIndicator('connected');
            clearInterval(flapInterval);
            if (currentVRM && currentVRM.expressionManager) {
                currentVRM.expressionManager.setValue('aa', 0);
            }
        };
        
        utterance.onerror = () => {
            isSpeaking = false;
            updateStatusIndicator('connected');
            clearInterval(flapInterval);
            if (currentVRM && currentVRM.expressionManager) {
                currentVRM.expressionManager.setValue('aa', 0);
            }
        };
        
        window.speechSynthesis.speak(utterance);
    } else {
        console.warn("Speech synthesis fallback not supported in this browser.");
        updateStatusIndicator('connected');
    }
}

// Send Text Message
function sendTextMessage() {
    const text = textInput.value.trim();
    if (!text) return;
    
    if (socket && socket.readyState === WebSocket.OPEN) {
        addChatBubble('user', text);
        textInput.value = '';
        socket.send(JSON.stringify({
            type: 'text',
            content: text
        }));
        updateStatusIndicator('thinking');
    } else {
        addChatBubble('assistant', 'I am still reconnecting. Please try again in a moment.');
    }
}

// Add Chat Message Bubbles to Log
function addChatBubble(sender, text) {
    const bubble = document.createElement('div');
    bubble.className = `chat-bubble ${sender}-bubble`;
    
    const senderName = document.createElement('div');
    senderName.className = 'bubble-sender';
    senderName.innerText = sender === 'user' ? 'You' : 'Sakura';
    
    const content = document.createElement('div');
    content.className = 'bubble-content';
    content.innerText = text;
    
    bubble.appendChild(senderName);
    bubble.appendChild(content);
    chatHistory.appendChild(bubble);
    
    // Auto-scroll chat log
    chatHistory.scrollTop = chatHistory.scrollHeight;
}

// Voice recording controls
async function startRecording() {
    audioChunks = [];
    isRecording = true;
    micBtn.classList.add('recording');
    audioHelperText.innerText = "Speak now... (click again to stop)";
    let stream = null;
    
    try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            throw new Error("Microphone recording is not supported in this browser.");
        }

        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
        
        // WebM is widely supported and compact
        mediaRecorder = mimeType
            ? new MediaRecorder(stream, { mimeType })
            : new MediaRecorder(stream);
        
        mediaRecorder.ondataavailable = (event) => {
            if (event.data.size > 0) {
                audioChunks.push(event.data);
            }
        };
        
        mediaRecorder.onstop = () => {
            isRecording = false;
            micBtn.classList.remove('recording');

            if (audioChunks.length === 0) {
                audioHelperText.innerText = "No audio captured. Please try again.";
                stream.getTracks().forEach(track => track.stop());
                return;
            }

            const audioBlob = new Blob(audioChunks, { type: mimeType || 'audio/webm' });
            
            // Send binary packet over WS
            if (socket && socket.readyState === WebSocket.OPEN) {
                socket.send(audioBlob);
                updateStatusIndicator('transcribing');
            } else {
                audioHelperText.innerText = "Still reconnecting. Please try again.";
            }
            
            // Stop mic capture stream
            stream.getTracks().forEach(track => track.stop());
        };
        
        mediaRecorder.start(250); // Get chunks every 250ms
    } catch (e) {
        console.error("Error accessing microphone:", e);
        isRecording = false;
        micBtn.classList.remove('recording');
        audioHelperText.innerText = "Error: Mic access denied";
        if (stream) {
            stream.getTracks().forEach(track => track.stop());
        }
        alert("Microphone access is required to use voice chat!");
    }
}

function stopRecording() {
    isRecording = false;
    micBtn.classList.remove('recording');
    
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        mediaRecorder.stop();
    }
}

// Event Listeners setup
function initEventListeners() {
    // Microphone button trigger
    micBtn.addEventListener('click', () => {
        // Initialize AudioContext on first interaction (browser requirement)
        if (!audioContext) {
            audioContext = new (window.AudioContext || window.webkitAudioContext)();
        }
        
        if (isRecording) {
            stopRecording();
        } else {
            startRecording();
        }
    });
    
    // Text inputs
    sendBtn.addEventListener('click', sendTextMessage);
    textInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
            sendTextMessage();
        }
    });
    
    // Reset camera button
    resetCamBtn.addEventListener('click', () => {
        orbitControls.reset();
        camera.position.set(0, 1.4, 1.25);
        orbitControls.target.set(0.0, 1.4, 0.0);
    });
    
    // Toggle blinking
    blinkToggleBtn.addEventListener('click', () => {
        autoBlink = !autoBlink;
        if (autoBlink) {
            blinkToggleBtn.classList.remove('active');
            blinkToggleBtn.title = "Disable Auto-Blinking";
        } else {
            blinkToggleBtn.classList.add('active');
            blinkToggleBtn.title = "Enable Auto-Blinking";
            if (currentVRM && currentVRM.expressionManager) {
                currentVRM.expressionManager.setValue('blinkLeft', 0);
                currentVRM.expressionManager.setValue('blinkRight', 0);
            }
        }
    });
}

// Run initializer
init();
