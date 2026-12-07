import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Image, KeyboardAvoidingView, Modal, Platform, Pressable,
  ScrollView, StyleSheet, Text, TextInput, View
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import Constants from 'expo-constants';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import Markdown from 'react-native-markdown-display';
import { prepareAttachment, uploadAttachment } from './attachmentApi';
import { checkConnection, cleanServerUrl, newSession, sendChat } from './chatApi';

const logo = require('./assets/tuddy-logo.png');
const attachmentTypes = [
  'application/pdf',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'image/*',
];
const suggestions = [
  { number: '01', label: 'Explain a concept', detail: 'Break down a topic', question: 'How does cellular respiration work?' },
  { number: '02', label: 'Try a practice quiz', detail: 'Check what you remember', question: 'Quiz me on cellular respiration.' },
  { number: '03', label: 'Give me a hint', detail: 'Get unstuck, step by step', question: 'Give me a hint about why cells need ATP.' },
];
const demoEmail = 'student@gmail.com';
const demoPassword = '12345678';

function sampleReply(question) {
  if (/\b(?:quiz|practice|test me)\b/i.test(question)) {
    return '**Quick practice**\n\nWhich part of a cell makes most of its ATP during cellular respiration?\n\nA. Nucleus\n\nB. Mitochondria\n\nC. Cell membrane\n\n**Answer:** B. Mitochondria.';
  }
  if (/\bhint\b/i.test(question)) {
    return '**Hint:** Think of ATP as a reusable battery. What kinds of work would a cell need energy for? Try naming two examples.';
  }
  if (/\b(?:cellular respiration|atp)\b/i.test(question)) {
    return '**Cellular respiration** is how cells transfer energy from glucose to ATP. ATP then powers work like moving molecules and building proteins.\n\n**Quick check:** Why is it useful to move energy from glucose into ATP first?';
  }
  return 'You sent a message successfully. This local demo uses sample replies. Try a starter prompt to see a sample explanation, quiz, or hint.';
}

function Brand({ subtitle }) {
  return (
    <View style={styles.brand}>
      <Image source={logo} accessible={false} accessibilityIgnoresInvertColors style={styles.logo} />
      <View>
        <Text style={styles.title}>Tuddy</Text>
        {!!subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}
      </View>
    </View>
  );
}

function DemoSignIn({ onSignIn, onUseConnection }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  const passwordField = useRef(null);

  function signIn() {
    if (email.trim().toLowerCase() !== demoEmail || password !== demoPassword) {
      setNotice('Those details don’t match the demo account. Tap Use demo details to fill them in.');
      return;
    }
    onSignIn();
  }

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView style={styles.keyboard} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.loginScroll}>
          <View style={styles.loginShell}>
            <View style={styles.loginHeader}>
              <Brand />
              <View style={styles.demoPill}><Text style={styles.demoPillText}>MOBILE DEMO</Text></View>
            </View>
            <View style={styles.loginIntro}>
              <View style={styles.introCopy}>
                <Text style={styles.heroKicker}>YOUR AI STUDY BUDDY</Text>
                <Text accessibilityRole="header" style={styles.loginTitle}>Study with a little help.</Text>
              </View>
              <View style={styles.loginMascotTile}>
                <Image source={logo} accessible={false} accessibilityIgnoresInvertColors style={styles.mascot} />
              </View>
            </View>
            <View style={styles.loginCard}>
              <View style={styles.formHeading}>
                <Text accessibilityRole="header" style={styles.loginHeading}>Try the Tuddy demo</Text>
                <Text style={styles.modalText}>Use a sample account to look around.</Text>
              </View>
              <View style={styles.loginField}>
                <Text style={styles.fieldLabel}>Email address</Text>
                <TextInput accessibilityLabel="Email address" placeholder="student@gmail.com"
                  placeholderTextColor={colors.muted} value={email} onChangeText={value => { setEmail(value); setNotice(''); }}
                  autoCapitalize="none" autoCorrect={false} keyboardType="email-address" style={styles.addressInput}
                  returnKeyType="next" onSubmitEditing={() => passwordField.current?.focus()} />
              </View>
              <View style={styles.loginField}>
                <Text style={styles.fieldLabel}>Password</Text>
                <TextInput ref={passwordField} accessibilityLabel="Password" placeholder="Enter the demo password"
                  placeholderTextColor={colors.muted} value={password}
                  onChangeText={value => { setPassword(value); setNotice(''); }}
                  secureTextEntry autoCapitalize="none" autoCorrect={false} style={styles.addressInput}
                  returnKeyType="go" onSubmitEditing={signIn} />
              </View>
              {!!notice && <View style={styles.errorBox} accessibilityRole="alert"><Text style={styles.errorText}>{notice}</Text></View>}
              <Pressable accessibilityRole="button" onPress={signIn} style={styles.loginPrimary}>
                <Text style={styles.sendText}>Log in to demo</Text>
              </Pressable>
            </View>
            <View style={styles.signInAlternatives}>
              <Pressable accessibilityRole="button" onPress={() => {
                setEmail(demoEmail);
                setPassword(demoPassword);
                setNotice('');
              }} style={styles.textButton}>
                <Text style={styles.secondaryButtonText}>Use demo details</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={onUseConnection} style={styles.textButton}>
                <Text style={styles.connectedLink}>Use a connected PC</Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function getDefaultAddress() {
  if (Platform.OS === 'web') return 'http://127.0.0.1:7860';
  if (!__DEV__) return '';

  // Expo Go and the Tuddy Python UI run on the same computer, on different ports.
  const hostUri = Constants.expoConfig?.hostUri;
  if (!hostUri) return '';
  try {
    const host = new URL('http://' + hostUri.replace(/^[a-z][a-z\d+.-]*:\/\//i, '')).hostname;
    const parts = host.split('.').map(Number);
    const [first, second] = parts;
    const isPrivateIPv4 = parts.length === 4 && parts.every(
      part => Number.isInteger(part) && part >= 0 && part <= 255
    ) && (
      first === 10 ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168)
    );
    return isPrivateIPv4 || host.endsWith('.local') ? `http://${host}:7860` : '';
  } catch {
    return '';
  }
}

export default function App() {
  const [mode, setMode] = useState(__DEV__ ? 'sign-in' : 'connected');
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {__DEV__ && mode === 'sign-in'
        ? <DemoSignIn onSignIn={() => setMode('demo')} onUseConnection={() => setMode('connected')} />
        : <StudyRoom key={mode} demoMode={__DEV__ && mode === 'demo'} onExit={__DEV__ ? () => setMode('sign-in') : null} />}
    </SafeAreaProvider>
  );
}

function StudyRoom({ demoMode, onExit }) {
  const [initialUrl] = useState(getDefaultAddress);
  const [connection, setConnection] = useState(null);
  const [address, setAddress] = useState(initialUrl);
  const [connectionOpen, setConnectionOpen] = useState(false);
  const [connectionError, setConnectionError] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [inputHeight, setInputHeight] = useState(46);
  const [attachmentMenuOpen, setAttachmentMenuOpen] = useState(false);
  const [attachment, setAttachment] = useState(null);
  const [attachmentError, setAttachmentError] = useState('');
  const [pickingAttachment, setPickingAttachment] = useState(false);
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const list = useRef(null);
  const nearBottom = useRef(true);
  const sessionId = useRef(null);
  const request = useRef(null);
  const connectionRequest = useRef(null);
  const uploadRequest = useRef(null);
  const pickerRun = useRef(0);
  const nextTurn = useRef(0);
  const mounted = useRef(true);

  function resetChat() {
    if (request.current || uploadRequest.current || pickingAttachment) return;
    pickerRun.current += 1;
    setMessages([]);
    setDraft('');
    setError('');
    setAttachment(null);
    setAttachmentError('');
    setAttachmentMenuOpen(false);
    sessionId.current = null;
    nearBottom.current = true;
  }

  const connect = useCallback(async (target, fromSettings = false) => {
    if (demoMode || connectionRequest.current || request.current) return null;
    const controller = new AbortController();
    connectionRequest.current = controller;
    const showError = fromSettings ? setConnectionError : setError;
    setConnecting(true);
    showError('');
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const serverUrl = cleanServerUrl(target);
      if (Platform.OS !== 'web' && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(serverUrl).hostname)) {
        throw new Error("Use your computer's Wi-Fi IPv4 address. Localhost means this phone.");
      }
      await checkConnection(serverUrl, controller.signal);
      if (!mounted.current || connectionRequest.current !== controller) return null;
      sessionId.current = newSession();
      setMessages([]);
      nearBottom.current = true;
      setAddress(serverUrl);
      setConnection(serverUrl);
      setError('');
      setConnectionOpen(false);
      return serverUrl;
    } catch (problem) {
      if (mounted.current && connectionRequest.current === controller) {
        showError(controller.signal.aborted
          ? 'The connection timed out. Check Wi-Fi and the Python server.'
          : problem.message || 'Cannot connect to Tuddy.');
      }
      return null;
    } finally {
      clearTimeout(timeout);
      if (connectionRequest.current === controller) {
        connectionRequest.current = null;
        if (mounted.current) setConnecting(false);
      }
    }
  }, [demoMode]);

  useEffect(() => {
    mounted.current = true;
    if (!demoMode && initialUrl) void connect(initialUrl);
    return () => {
      mounted.current = false;
      request.current?.abort();
      uploadRequest.current?.abort();
      pickerRun.current += 1;
      const pendingConnection = connectionRequest.current;
      connectionRequest.current = null;
      pendingConnection?.abort();
    };
  }, [connect, demoMode, initialUrl]);

  async function chooseAttachment(source) {
    if (pickingAttachment || uploadRequest.current || request.current) return;
    const run = ++pickerRun.current;
    setAttachmentMenuOpen(false);
    setAttachmentError('');
    // Some browsers leave the picker promise pending after Cancel.
    if (Platform.OS !== 'web') setPickingAttachment(true);
    try {
      const result = source === 'photos'
        ? await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 })
        : await DocumentPicker.getDocumentAsync({
            type: attachmentTypes, multiple: false, copyToCacheDirectory: true, base64: false,
          });
      if (!mounted.current || pickerRun.current !== run || result.canceled || !result.assets?.[0]) return;
      setAttachment(prepareAttachment(result.assets[0]));
    } catch (problem) {
      if (mounted.current && pickerRun.current === run) {
        setAttachmentError(problem.message || 'Could not open that file.');
      }
    } finally {
      if (mounted.current && pickerRun.current === run) setPickingAttachment(false);
    }
  }

  async function uploadSelectedAttachment() {
    if (demoMode || !attachment || attachment.uploaded || pickingAttachment ||
        uploadRequest.current || request.current || connectionRequest.current) return;
    if (!connection && !address.trim()) {
      setAttachmentError('Connect to Tuddy before uploading.');
      return;
    }
    const controller = new AbortController();
    uploadRequest.current = controller;
    setUploadingAttachment(true);
    setAttachmentError('');
    const timeout = setTimeout(() => controller.abort(), 60000);
    try {
      const serverUrl = connection ?? await connect(address);
      if (!serverUrl || !mounted.current) return;
      await uploadAttachment(serverUrl, attachment, controller.signal);
      if (mounted.current) setAttachment({ name: attachment.name, uploaded: true });
    } catch (problem) {
      if (mounted.current) setAttachmentError(controller.signal.aborted
        ? 'The upload timed out. Try again.'
        : problem.message || 'Could not upload the file.');
    } finally {
      clearTimeout(timeout);
      uploadRequest.current = null;
      if (mounted.current) setUploadingAttachment(false);
    }
  }

  async function submit() {
    const question = draft.trim();
    if (!question || request.current || connectionRequest.current || uploadRequest.current) return;
    if (demoMode) {
      const id = String(++nextTurn.current);
      nearBottom.current = true;
      setDraft('');
      setInputHeight(46);
      setMessages(previous => [...previous,
        { id: `${id}-user`, role: 'user', content: question },
        { id, role: 'assistant', content: sampleReply(question) },
      ]);
      return;
    }
    if (!connection && !address.trim()) {
      setError('Open Tuddy with the Expo QR code on the same Wi-Fi, or set the PC address in Connection.');
      return;
    }
    const serverUrl = connection ?? await connect(address);
    if (!serverUrl || !mounted.current) return;
    const previous = messages;
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 110000);
    const id = String(++nextTurn.current);
    setBusy(true);
    setError('');
    setDraft('');
    setInputHeight(46);
    nearBottom.current = true;
    setMessages([...previous,
      { id: `${id}-user`, role: 'user', content: question },
      { id, role: 'assistant', content: '' },
    ]);
    try {
      sessionId.current ??= newSession();
      const reply = await sendChat(serverUrl, sessionId.current, question, controller.signal);
      if (mounted.current) setMessages(current => current.map(message =>
        message.id === id ? { ...message, content: reply } : message));
    } catch (problem) {
      if (mounted.current) {
        setMessages(previous);
        setDraft(question);
        setError(controller.signal.aborted ? 'The reply timed out. Try again shortly.' :
          problem.message || 'Connection lost. Check that the Python server is still running.');
      }
    } finally {
      clearTimeout(timeout);
      request.current = null;
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView style={styles.keyboard} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.shell}>
          <View style={styles.header}>
            <Brand subtitle={demoMode ? 'Local demo' : 'Your study buddy'} />
            <View style={styles.headerActions}>
              {!demoMode && <Pressable accessibilityRole="button" accessibilityLabel="Connection settings"
                disabled={busy || connecting || uploadingAttachment} onPress={() => {
                  setConnectionError('');
                  setConnectionOpen(true);
                }} style={styles.headerButton}>
                <Text style={styles.secondaryButtonText}>{connection ? 'Connection' : 'Connect'}</Text>
              </Pressable>}
              <Pressable accessibilityRole="button" accessibilityLabel="Start a new chat"
                disabled={busy || pickingAttachment || uploadingAttachment || (!messages.length && !attachment)} onPress={resetChat}
                style={[styles.headerButton, (!messages.length && !attachment || busy || uploadingAttachment) && styles.disabled]}>
                <Text style={styles.secondaryButtonText}>New chat</Text>
              </Pressable>
              {onExit && <Pressable accessibilityRole="button" accessibilityLabel={demoMode ? 'Log out' : 'Back to demo sign in'}
                onPress={onExit} style={styles.headerButton}>
                <Text style={styles.secondaryButtonText}>{demoMode ? 'Log out' : 'Back'}</Text>
              </Pressable>}
            </View>
          </View>

          <ScrollView ref={list} style={styles.conversation}
            contentContainerStyle={[styles.messageList, !messages.length && styles.emptyList]}
            keyboardShouldPersistTaps="handled" scrollEventThrottle={100}
            onScroll={({ nativeEvent }) => {
              nearBottom.current = nativeEvent.contentSize.height - nativeEvent.layoutMeasurement.height - nativeEvent.contentOffset.y < 120;
            }}
            onContentSizeChange={() => {
              if (nearBottom.current) list.current?.scrollToEnd({ animated: false });
            }}>
            {!messages.length ? (
              <View style={styles.welcome}>
                <View style={styles.welcomeHero}>
                  <View style={styles.welcomeIntro}>
                    <View style={styles.introCopy}>
                      <Text style={styles.kicker}>STUDY ROOM</Text>
                      <Text accessibilityRole="header" style={styles.welcomeTitle}>What are we studying?</Text>
                    </View>
                    <View style={styles.studyMascotTile}>
                      <Image source={logo} accessible={false} accessibilityIgnoresInvertColors style={styles.mascot} />
                    </View>
                  </View>
                  <Text style={styles.welcomeText}>{demoMode ? 'Try a starter prompt to see how Tuddy helps you study.' : 'Ask a question or choose a starting point.'}</Text>
                </View>
                <Text accessibilityRole="header" style={styles.shortcutHeading}>QUICK START</Text>
                <View style={styles.suggestions}>
                  {suggestions.map(({ number, label, detail, question }, index) => (
                    <Pressable key={label} accessibilityRole="button" accessibilityLabel={label}
                      accessibilityHint={detail} onPress={() => setDraft(question)}
                      style={({ pressed }) => [styles.suggestion, pressed && styles.suggestionPressed]}>
                      <View style={[styles.suggestionBadge, index === 1 && styles.warmBadge, index === 2 && styles.lilacBadge]}>
                        <Text style={styles.suggestionNumber}>{number}</Text>
                      </View>
                      <View style={styles.suggestionCopy}>
                        <Text style={styles.suggestionText}>{label}</Text>
                        <Text style={styles.suggestionDetail}>{detail}</Text>
                      </View>
                      <Text style={styles.arrow}>→</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : messages.map((message) => (
              <View key={message.id} style={[styles.messageRow, message.role === 'user' && styles.userRow]}>
                <Text style={styles.messageLabel}>{message.role === 'user' ? 'You' : 'Tuddy'}</Text>
                <View style={[styles.bubble, message.role === 'user' ? styles.userBubble : styles.tutorBubble]}>
                  {!message.content ? <View style={styles.thinking}>
                    <ActivityIndicator size="small" color={colors.forest} /><Text style={styles.thinkingText}>Thinking…</Text>
                  </View> : message.role === 'user'
                    ? <Text selectable style={styles.userText}>{message.content}</Text>
                    : <Markdown style={markdownStyles}
                        onLinkPress={(url) => /^https?:\/\//i.test(url)}
                        rules={{ image: () => null }}>
                        {message.content}
                      </Markdown>}
                </View>
              </View>
            ))}
          </ScrollView>

          <View style={styles.composerArea}>
            {!!error && <View accessibilityRole="alert" style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View>}
            {!!attachmentError && <View accessibilityRole="alert" style={styles.errorBox}><Text style={styles.errorText}>{attachmentError}</Text></View>}
            {attachmentMenuOpen && (
              <View style={styles.attachmentMenu}>
                <Pressable accessibilityRole="button" onPress={() => chooseAttachment('files')} style={styles.headerButton}>
                  <Text style={styles.attachmentActionText}>Choose file</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => chooseAttachment('photos')} style={styles.headerButton}>
                  <Text style={styles.attachmentActionText}>Choose photo</Text>
                </Pressable>
              </View>
            )}
            {attachment && (
              <View style={styles.attachmentCard}>
                <View style={styles.attachmentDetails}>
                  <Text numberOfLines={1} style={styles.attachmentName}>{attachment.name}</Text>
                  <Text accessibilityLiveRegion="polite" style={styles.attachmentNote}>
                    {demoMode ? 'Preview only. This file stays on your device.' : attachment.uploaded
                      ? 'Uploaded to your PC. Chat can’t read it yet.' : 'Selected on your device. Send is for text only.'}
                  </Text>
                </View>
                {!demoMode && !attachment.uploaded && (
                  <Pressable accessibilityRole="button" accessibilityLabel="Upload file"
                    disabled={busy || connecting || pickingAttachment || uploadingAttachment}
                    onPress={uploadSelectedAttachment}
                    style={[styles.uploadButton, (busy || connecting || pickingAttachment || uploadingAttachment) && styles.sendDisabled]}>
                    {uploadingAttachment ? <ActivityIndicator color={colors.white} size="small" />
                      : <Text style={styles.sendText}>Upload</Text>}
                  </Pressable>
                )}
                <Pressable accessibilityRole="button" accessibilityLabel={attachment.uploaded ? 'Dismiss uploaded file' : 'Remove selected file'}
                  disabled={uploadingAttachment || pickingAttachment} onPress={() => {
                    pickerRun.current += 1;
                    setAttachment(null);
                    setAttachmentError('');
                  }} style={styles.attachmentRemove}>
                  <Text style={styles.attachmentActionText}>×</Text>
                </Pressable>
              </View>
            )}
            <View style={styles.composer}>
              <Pressable accessibilityRole="button" accessibilityLabel="Add attachment"
                accessibilityState={{ expanded: attachmentMenuOpen }}
                disabled={busy || pickingAttachment || uploadingAttachment}
                onPress={() => setAttachmentMenuOpen(value => !value)}
                style={[styles.attachmentButton, attachmentMenuOpen && styles.attachmentButtonOpen,
                  (busy || pickingAttachment || uploadingAttachment) && styles.disabled]}>
                <Text style={styles.attachmentIcon}>+</Text>
              </Pressable>
              <TextInput accessibilityLabel="Your question" placeholder="Ask a study question…"
                placeholderTextColor={colors.muted} value={draft} onChangeText={setDraft}
                multiline editable={!busy} maxLength={12000}
                onContentSizeChange={({ nativeEvent }) => setInputHeight(Math.min(130, Math.max(46, nativeEvent.contentSize.height)))}
                onKeyPress={Platform.OS === 'web' ? (event) => {
                  if (event.nativeEvent.key === 'Enter' && !event.nativeEvent.shiftKey) {
                    event.preventDefault(); submit();
                  }
                } : undefined}
                style={[styles.input, { height: inputHeight }]} />
              <Pressable accessibilityRole="button" accessibilityLabel="Send message"
                disabled={busy || connecting || uploadingAttachment || !draft.trim()} onPress={submit}
                style={[styles.send, (busy || connecting || uploadingAttachment || !draft.trim()) && styles.sendDisabled]}>
                <Text style={styles.sendText}>Send</Text>
              </Pressable>
            </View>
            <Text accessibilityLiveRegion="polite" style={styles.footnote}>{demoMode ? 'Local demo · Sample replies · Chat is temporary'
              : busy ? 'Tuddy is replying…'
              : connecting ? 'Connecting to Tuddy…'
              : connection ? 'Chat history is temporary.'
              : initialUrl ? 'Keep Tuddy running on your computer.' : 'Set your PC address in Connection.'}</Text>
          </View>
        </View>
      </KeyboardAvoidingView>

      <Modal visible={connectionOpen} transparent animationType="fade"
        onRequestClose={() => !connecting && setConnectionOpen(false)}>
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Connect to Tuddy</Text>
            <Text style={styles.modalText}>Enter your computer’s Tuddy address. Keep both devices on the same Wi-Fi.</Text>
            <Text style={styles.fieldLabel}>Computer address</Text>
            <TextInput accessibilityLabel="Computer address" value={address} onChangeText={setAddress}
              autoCapitalize="none" autoCorrect={false} keyboardType="url" editable={!connecting}
              placeholder="http://192.168.1.20:7860" placeholderTextColor={colors.muted} style={styles.addressInput} />
            {!!connectionError && <Text accessibilityRole="alert" style={styles.errorText}>{connectionError}</Text>}
            <View style={styles.modalActions}>
              <Pressable accessibilityRole="button" disabled={connecting}
                onPress={() => setConnectionOpen(false)} style={styles.headerButton}>
                <Text style={styles.secondaryButtonText}>Close</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={connecting || !address.trim()}
                onPress={() => connect(address, true)} style={[styles.connectButton, !address.trim() && styles.sendDisabled]}>
                {connecting ? <ActivityIndicator color={colors.white} size="small" /> : <Text style={styles.sendText}>Connect</Text>}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const colors = {
  paper: '#F7F4EB',
  forest: '#143C32',
  mint: '#DCEFE3',
  ink: '#172B24',
  muted: '#506458',
  rule: '#D7E1D7',
  white: '#FFFFFF',
  warm: '#FFF4DB',
  lilac: '#EEE8F7',
  fieldEdge: '#A8B9AB',
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.paper },
  keyboard: { flex: 1 },
  shell: { flex: 1, width: '100%', maxWidth: 860, alignSelf: 'center', backgroundColor: colors.paper },
  header: { paddingVertical: 10, paddingHorizontal: 20, borderBottomWidth: 1, borderColor: colors.rule,
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  logo: { width: 38, height: 38, borderRadius: 11, backgroundColor: colors.warm, resizeMode: 'contain' },
  title: { fontSize: 22, fontWeight: '800', color: colors.forest, letterSpacing: -0.8 },
  subtitle: { fontSize: 12, color: colors.muted },
  headerActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 5 },
  headerButton: { minHeight: 44, paddingHorizontal: 11, borderRadius: 11,
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.mint },
  secondaryButtonText: { fontSize: 13, fontWeight: '700', color: colors.forest },
  disabled: { opacity: 0.48 },

  loginScroll: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 14, paddingBottom: 16 },
  loginShell: { width: '100%', maxWidth: 440, alignSelf: 'center', gap: 18 },
  loginHeader: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  demoPill: { backgroundColor: colors.mint, borderRadius: 20, paddingHorizontal: 11, paddingVertical: 7 },
  demoPillText: { color: colors.forest, fontSize: 10, fontWeight: '800', letterSpacing: 0.7 },
  loginIntro: { padding: 17, borderRadius: 24, backgroundColor: colors.forest, flexDirection: 'row',
    alignItems: 'center', gap: 12, minHeight: 130 },
  introCopy: { flex: 1, minWidth: 0, gap: 6 },
  heroKicker: { color: colors.mint, fontSize: 10, lineHeight: 14, fontWeight: '800', letterSpacing: 0.8 },
  kicker: { color: colors.forest, fontSize: 11, lineHeight: 15, fontWeight: '800', letterSpacing: 1 },
  loginTitle: { color: colors.white, fontSize: 30, lineHeight: 33, fontWeight: '800', letterSpacing: -0.9 },
  loginMascotTile: { width: 82, height: 82, borderRadius: 19, backgroundColor: colors.warm, justifyContent: 'center', alignItems: 'center' },
  studyMascotTile: { width: 76, height: 76, borderRadius: 17, backgroundColor: colors.warm, justifyContent: 'center', alignItems: 'center' },
  mascot: { width: '94%', height: '94%', resizeMode: 'contain' },
  loginCard: { gap: 13 },
  formHeading: { gap: 4, marginBottom: 2 },
  loginHeading: { color: colors.ink, fontSize: 25, lineHeight: 30, fontWeight: '800', letterSpacing: -0.6 },
  loginField: { gap: 6 },
  loginPrimary: { backgroundColor: colors.forest, borderRadius: 13, minHeight: 48,
    paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center', marginTop: 2 },
  signInAlternatives: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8,
    borderTopWidth: 1, borderColor: colors.rule },
  textButton: { minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  connectedLink: { color: colors.forest, fontSize: 13, fontWeight: '700', textDecorationLine: 'underline' },

  conversation: { flex: 1 },
  messageList: { paddingHorizontal: 20, paddingVertical: 16, gap: 16 },
  emptyList: { flexGrow: 1 },
  welcome: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  welcomeHero: { padding: 16, borderRadius: 23, backgroundColor: colors.mint, gap: 10 },
  welcomeIntro: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  welcomeTitle: { fontSize: 28, lineHeight: 31, fontWeight: '800', color: colors.ink, letterSpacing: -0.8 },
  welcomeText: { fontSize: 14, lineHeight: 20, color: colors.muted, maxWidth: 385 },
  shortcutHeading: { color: colors.forest, fontSize: 11, fontWeight: '800', letterSpacing: 1.2,
    marginTop: 22, marginBottom: 9 },
  suggestions: { gap: 8 },
  suggestion: { borderWidth: 1, borderColor: colors.rule, borderRadius: 15, minHeight: 60, paddingHorizontal: 10,
    paddingVertical: 7, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.white },
  suggestionPressed: { backgroundColor: '#EDF5EE' },
  suggestionBadge: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.mint,
    alignItems: 'center', justifyContent: 'center' },
  warmBadge: { backgroundColor: colors.warm },
  lilacBadge: { backgroundColor: colors.lilac },
  suggestionNumber: { color: colors.forest, fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },
  suggestionCopy: { flex: 1, minWidth: 0, gap: 2 },
  suggestionText: { color: colors.ink, fontWeight: '700', fontSize: 15, lineHeight: 19 },
  suggestionDetail: { color: colors.muted, fontSize: 12, lineHeight: 16 },
  arrow: { color: colors.forest, fontSize: 19, marginHorizontal: 4 },
  messageRow: { alignItems: 'flex-start', width: '100%' },
  userRow: { alignItems: 'flex-end' },
  messageLabel: { fontSize: 12, fontWeight: '700', color: colors.muted, marginBottom: 6, marginHorizontal: 4 },
  bubble: { paddingHorizontal: 14, paddingVertical: 10, maxWidth: '94%', borderRadius: 17 },
  userBubble: { backgroundColor: colors.forest, borderTopRightRadius: 6 },
  tutorBubble: { backgroundColor: colors.white, borderTopLeftRadius: 6, borderWidth: 1, borderColor: colors.rule },
  userText: { fontSize: 16, lineHeight: 23, color: colors.white },
  thinking: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  thinkingText: { color: colors.muted, fontSize: 14 },

  composerArea: { borderTopWidth: 1, borderColor: colors.rule, paddingHorizontal: 16, paddingVertical: 10,
    backgroundColor: colors.white },
  attachmentMenu: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 8 },
  attachmentCard: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 10, paddingRight: 4,
    paddingVertical: 4, marginBottom: 8, borderRadius: 12, backgroundColor: colors.mint },
  attachmentDetails: { flex: 1, minWidth: 0, paddingVertical: 6 },
  attachmentName: { fontWeight: '700', color: colors.ink, fontSize: 14 },
  attachmentNote: { fontSize: 12, lineHeight: 17, color: colors.muted, marginTop: 3 },
  uploadButton: { minWidth: 64, minHeight: 44, paddingHorizontal: 8, borderRadius: 10, alignItems: 'center',
    justifyContent: 'center', backgroundColor: colors.forest },
  attachmentRemove: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  attachmentActionText: { fontSize: 14, fontWeight: '700', color: colors.forest },
  attachmentButton: { width: 44, height: 44, borderRadius: 11, backgroundColor: colors.mint,
    alignItems: 'center', justifyContent: 'center' },
  attachmentButtonOpen: { backgroundColor: '#C2E0CC' },
  attachmentIcon: { fontSize: 24, lineHeight: 29, color: colors.forest, fontWeight: '700' },
  composer: { flexDirection: 'row', alignItems: 'flex-end', padding: 5, gap: 5, borderWidth: 1,
    borderColor: colors.rule, borderRadius: 16, backgroundColor: colors.paper },
  input: { flex: 1, minWidth: 0, paddingHorizontal: 7, paddingVertical: 11, fontSize: 16, color: colors.ink,
    lineHeight: 23, textAlignVertical: 'top' },
  send: { minHeight: 44, minWidth: 60, paddingHorizontal: 11, borderRadius: 11, backgroundColor: colors.forest,
    alignItems: 'center', justifyContent: 'center' },
  sendText: { color: colors.white, fontWeight: '800', fontSize: 14 },
  sendDisabled: { backgroundColor: '#39564D', opacity: 0.62 },
  footnote: { textAlign: 'center', color: colors.muted, fontSize: 11, lineHeight: 15, marginTop: 6 },

  errorBox: { backgroundColor: '#FFF0E9', borderColor: '#DBAE9C', borderWidth: 1,
    padding: 9, borderRadius: 10, marginBottom: 6 },
  errorText: { color: '#782D1A', fontSize: 13, lineHeight: 19 },
  modalBackdrop: { flex: 1, backgroundColor: '#132B23A6', justifyContent: 'center', alignItems: 'center', padding: 18 },
  modalCard: { backgroundColor: colors.white, borderWidth: 1, borderColor: colors.rule, borderRadius: 20,
    padding: 18, width: '100%', maxWidth: 440, gap: 11 },
  modalTitle: { fontSize: 23, fontWeight: '800', color: colors.ink },
  modalText: { fontSize: 14, lineHeight: 20, color: colors.muted },
  fieldLabel: { fontSize: 13, fontWeight: '700', color: colors.ink },
  addressInput: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 9, borderWidth: 1, borderColor: colors.fieldEdge,
    borderRadius: 12, fontSize: 16, color: colors.ink, backgroundColor: colors.white },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 4 },
  connectButton: { backgroundColor: colors.forest, minWidth: 90, minHeight: 44,
    borderRadius: 11, alignItems: 'center', justifyContent: 'center' }
});

const markdownStyles = {
  body: { color: colors.forest, fontSize: 16, lineHeight: 23 },
  paragraph: { marginTop: 3, marginBottom: 5 },
  heading1: { color: colors.forest, fontSize: 22, marginBottom: 8 },
  heading2: { color: colors.forest, fontSize: 20, marginBottom: 8 },
  heading3: { color: colors.forest, fontSize: 18, marginBottom: 6 },
  code_inline: { color: colors.forest, backgroundColor: colors.paper, borderRadius: 3, fontSize: 14 },
  fence: { color: colors.forest, backgroundColor: colors.paper, borderColor: colors.rule, fontSize: 13 },
  link: { color: colors.forest }
};
