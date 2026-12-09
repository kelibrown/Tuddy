import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Image, Keyboard, KeyboardAvoidingView, Platform, Pressable,
  ScrollView, StyleSheet, Text, TextInput, View
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import Constants from 'expo-constants';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import Markdown from 'react-native-markdown-display';
import { prepareAttachment, encodeAttachment } from './attachmentApi';
import { formatTutorMath } from './mathText';
import { checkConnection, cleanServerUrl, isLocalHost, logIn, logInStudent, logOut, pairPhone, sendChat, signUpStudent } from './chatApi';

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

function SignIn({ mode, address, onChangeAddress, initialNotice, onSignIn, onSwitchMode,
  ticket, onPaired, onReconnect }) {
  const demoMode = mode === 'demo';
  const student = mode === 'pair' && !!ticket;
  const pairing = mode === 'pair' && !ticket;
  const [creating, setCreating] = useState(false);
  const action = creating ? 'Create account' : pairing ? 'Connect to PC' : demoMode ? 'Log in to demo' : 'Log in';
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [created, setCreated] = useState(false);
  const [notice, setNotice] = useState(initialNotice);
  const [showAddress, setShowAddress] = useState(!address);
  const [signingIn, setSigningIn] = useState(false);
  const passwordField = useRef(null);
  const confirmationField = useRef(null);
  const pending = useRef(null);

  useEffect(() => () => {
    const active = pending.current;
    pending.current = null;
    active?.abort();
  }, []);

  function showForm(create) {
    Keyboard.dismiss();
    setCreating(create);
    setPassword('');
    setConfirmPassword('');
    setCreated(false);
    setNotice('');
  }

  async function submitCredentials() {
    if (pending.current) return;
    setCreated(false);
    const normalizedEmail = email.trim().toLowerCase();
    if (demoMode) {
      if (normalizedEmail !== demoEmail || password !== demoPassword) {
        setNotice('Those details don’t match the demo account. Tap Use demo details to fill them in.');
        return;
      }
      onSignIn();
      return;
    }
    if (pairing && code.length !== 8) {
      setNotice('Enter the 8 digits shown on your PC.');
      return;
    }
    if (!pairing && (!normalizedEmail || !password)) {
      setNotice('Enter your Tuddy email and password.');
      return;
    }
    if (creating) {
      if (normalizedEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
        setNotice('Enter a valid email address.');
        return;
      }
      const length = Array.from(password).length;
      if (!password.trim()) {
        setNotice('Choose a password that contains more than spaces.');
        return;
      }
      if (length < 8 || length > 128) {
        setNotice('Use a password with 8 to 128 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setNotice('Your passwords don’t match. Enter the same password twice.');
        return;
      }
    }
    if (__DEV__ && mode === 'account' && normalizedEmail === demoEmail && password === demoPassword) {
      setNotice('Choose Live AI and connect to your PC before using the student login.');
      return;
    }
    let url;
    try {
      url = cleanServerUrl(address, { allowLocalHttp: __DEV__ });
      const host = new URL(url).hostname;
      if (Platform.OS !== 'web' && (host === 'localhost' || host === '[::1]' || host.startsWith('127.'))) {
        throw new Error("Use your computer's Wi-Fi address. Localhost means this phone.");
      }
    } catch (problem) {
      setShowAddress(true);
      setNotice(problem.message);
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setSigningIn(true);
    Keyboard.dismiss();
    setNotice('');
    let reachedServer = false;
    const timeout = setTimeout(() => controller.abort(), pairing ? 10000 : 20000);
    try {
      if (student) {
        if (creating) {
          await signUpStudent(url, ticket, normalizedEmail, password, controller.signal);
          if (pending.current === controller) {
            showForm(false);
            setEmail(normalizedEmail);
            setCreated(true);
          }
          return;
        }
        const token = await logInStudent(url, ticket, normalizedEmail, password, controller.signal);
        if (pending.current === controller) onSignIn({ url, token, mode });
        return;
      }
      const info = await checkConnection(url, controller.signal);
      reachedServer = true;
      if (pairing && !info.pairing) {
        throw new Error('This PC is running the account server. Start MobileApi.py with --pair for Live AI.');
      }
      if (!pairing && info.pairing) {
        throw new Error('This PC is in pairing mode. Choose Live AI and enter the code from your PC.');
      }
      if (pairing) {
        const nextTicket = await pairPhone(url, code, controller.signal);
        if (pending.current === controller) onPaired(url, nextTicket);
        return;
      }
      const token = await logIn(url, normalizedEmail, password, controller.signal);
      if (pending.current === controller) onSignIn({ url, token, mode });
    } catch (problem) {
      if (pending.current === controller) {
        if (student && ([403, 410].includes(problem.status) || (!creating && problem.status === 404))) {
          onReconnect(problem.message);
          return;
        }
        if (!reachedServer && !student) setShowAddress(true);
        setNotice(controller.signal.aborted
          ? reachedServer ? 'The PC answered, but sign-in timed out. Check the Python window.'
            : 'The PC did not answer. Check Wi-Fi, the server address and port 8000.'
          : problem.message);
      }
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) {
        pending.current = null;
        setSigningIn(false);
      }
    }
  }

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView style={styles.keyboard} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.loginScroll}>
          <View style={styles.loginShell}>
            <View style={styles.loginHeader}>
              <Brand />
              <View style={styles.demoPill}><Text style={styles.demoPillText}>{pairing ? 'LIVE AI' : student ? 'STUDENT' : demoMode ? 'LOCAL DEMO' : 'TUDDY ACCOUNT'}</Text></View>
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
                <Text accessibilityRole="header" style={styles.loginHeading}>{creating ? 'Create your account' : pairing ? 'Connect to your PC' : demoMode ? 'Try the Tuddy demo' : 'Log in to Tuddy'}</Text>
                <Text style={styles.formText}>{pairing
                  ? 'Enter the 8-digit code from your PC, then sign in.'
                  : creating ? 'Create a student account to use whenever you connect to this PC.'
                  : student ? 'Welcome back. Sign in to continue studying.'
                  : demoMode ? 'Sample replies only. This mode does not use AI.' : 'Use your account from the Tuddy website.'}</Text>
              </View>
              {created && <Text accessibilityRole="alert" style={styles.successText}>Account created. Log in to start studying.</Text>}
              {pairing ? (
                <View style={styles.loginField}>
                  <Text style={styles.fieldLabel}>Pairing code</Text>
                  <TextInput accessibilityLabel="Pairing code" placeholder="8 digits" maxLength={8}
                    placeholderTextColor={colors.muted} value={code}
                    onChangeText={value => { setCode(value.replace(/[^0-9]/g, '')); setNotice(''); }}
                    autoComplete="off" keyboardType="number-pad" editable={!signingIn}
                    style={[styles.addressInput, styles.codeInput]} returnKeyType="go" onSubmitEditing={submitCredentials} />
                </View>
              ) : <>
              <View style={styles.loginField}>
                <Text style={styles.fieldLabel}>Email address</Text>
                <TextInput accessibilityLabel="Email address" placeholder={demoMode ? 'student@gmail.com' : 'you@example.com'}
                  placeholderTextColor={colors.muted} value={email} onChangeText={value => { setEmail(value); setNotice(''); }}
                  autoCapitalize="none" autoCorrect={false} keyboardType="email-address" editable={!signingIn} style={styles.addressInput}
                  returnKeyType="next" onSubmitEditing={() => passwordField.current?.focus()} />
              </View>
              <View style={styles.loginField}>
                <Text style={styles.fieldLabel}>Password</Text>
                <TextInput key={creating ? 'new-password' : 'login-password'} ref={passwordField}
                  accessibilityLabel="Password" placeholder={creating ? 'At least 8 characters' : demoMode ? 'Enter the demo password' : 'Enter your password'}
                  placeholderTextColor={colors.muted} value={password}
                  onChangeText={value => { setPassword(value); setNotice(''); }}
                  secureTextEntry autoCapitalize="none" autoCorrect={false} editable={!signingIn} style={styles.addressInput}
                  autoComplete={creating ? 'new-password' : 'current-password'} returnKeyType={creating ? 'next' : 'go'}
                  onSubmitEditing={creating ? () => confirmationField.current?.focus() : submitCredentials} />
              </View>
              {creating && <View style={styles.loginField}>
                <Text style={styles.fieldLabel}>Confirm password</Text>
                <TextInput ref={confirmationField} accessibilityLabel="Confirm password" placeholder="Re-enter your password"
                  placeholderTextColor={colors.muted} value={confirmPassword}
                  onChangeText={value => { setConfirmPassword(value); setNotice(''); }}
                  secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="new-password"
                  editable={!signingIn} style={styles.addressInput} returnKeyType="go" onSubmitEditing={submitCredentials} />
              </View>}
              </>}
              {!demoMode && !student && (
                <View style={styles.serverSettings}>
                  <Pressable accessibilityRole="button" accessibilityLabel="Server address"
                    accessibilityState={{ expanded: showAddress }} disabled={signingIn}
                    onPress={() => setShowAddress(value => !value)} style={styles.textButton}>
                    <Text style={styles.connectedLink}>{showAddress ? 'Hide server address' : 'Server address: ' + address}</Text>
                  </Pressable>
                  {showAddress && <View style={styles.loginField}>
                    <Text style={styles.fieldLabel}>Tuddy API address</Text>
                    <TextInput accessibilityLabel="Computer address" value={address}
                      onChangeText={value => { onChangeAddress(value); setNotice(''); }}
                      autoCapitalize="none" autoCorrect={false} keyboardType="url" editable={!signingIn}
                      placeholder={__DEV__ ? 'http://192.168.1.20:8000' : 'https://tuddy.example.com'}
                      placeholderTextColor={colors.muted} style={styles.addressInput} />
                    {__DEV__ && <Text style={styles.formText}>For a local server, use your computer’s Wi-Fi address and port 8000.</Text>}
                  </View>}
                </View>
              )}
              {!!notice && <View style={styles.errorBox} accessibilityRole="alert"><Text style={styles.errorText}>{notice}</Text></View>}
              <Pressable accessibilityRole="button" accessibilityLabel={action}
                accessibilityState={{ busy: signingIn }} disabled={signingIn} onPress={submitCredentials}
                style={[styles.loginPrimary, signingIn && styles.sendDisabled]}>
                {signingIn ? <ActivityIndicator color={colors.white} size="small" />
                  : <Text style={styles.sendText}>{action}</Text>}
              </Pressable>
              {student && <Pressable accessibilityRole="button" accessibilityLabel={creating ? 'Back to log in' : 'Sign up'}
                accessibilityState={{ disabled: signingIn }} disabled={signingIn}
                onPress={() => showForm(!creating)} style={styles.accountSwitch}>
                <Text style={styles.accountSwitchText}>{creating ? 'Already have an account? ' : 'Don’t have an account? '}
                  <Text style={styles.connectedLink}>{creating ? 'Log in' : 'Sign up'}</Text>
                </Text>
              </Pressable>}
            </View>
            {student && <Pressable accessibilityRole="button" disabled={signingIn}
              onPress={() => onReconnect('')} style={styles.changeConnection}>
              <Text style={styles.changeConnectionText}>Change connection</Text>
            </Pressable>}
            {__DEV__ && !student && <View style={styles.signInAlternatives}>
              {demoMode && <Pressable accessibilityRole="button" onPress={() => {
                setEmail(demoEmail);
                setPassword(demoPassword);
                setNotice('');
              }} style={styles.textButton}>
                <Text style={styles.secondaryButtonText}>Use demo details</Text>
              </Pressable>}
              {['pair', 'account', 'demo'].filter(option => option !== mode).map(option => (
                <Pressable key={option} accessibilityRole="button" disabled={signingIn}
                  onPress={() => onSwitchMode(option)} style={styles.textButton}>
                  <Text style={styles.connectedLink}>
                    {option === 'pair' ? 'Live AI' : option === 'account' ? 'Tuddy account' : 'Local demo'}
                  </Text>
                </Pressable>
              ))}
            </View>}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function getDefaultAddress() {
  const configuredUrl = process.env.EXPO_PUBLIC_TUDDY_API_URL?.trim();
  if (configuredUrl) return configuredUrl;
  if (!__DEV__) return '';
  if (Platform.OS === 'web') return 'http://127.0.0.1:8000';

  // Expo Go and the mobile API can run from the same computer on separate ports.
  const hostUri = Constants.expoConfig?.hostUri;
  if (!hostUri) return '';
  try {
    const host = new URL('http://' + hostUri.replace(/^[a-z][a-z\d+.-]*:\/\//i, '')).hostname;
    return isLocalHost(host) ? `http://${host}:8000` : '';
  } catch {
    return '';
  }
}

export default function App() {
  const [address, setAddress] = useState(getDefaultAddress);
  const [ticket, setTicket] = useState('');
  const [session, setSession] = useState(null);
  const [mode, setMode] = useState(__DEV__ ? 'pair' : 'account');
  const [demoOpen, setDemoOpen] = useState(false);
  const [notice, setNotice] = useState('');

  function exitChat(message = '') {
    setNotice(message);
    setSession(null);
    setDemoOpen(false);
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {session || (__DEV__ && demoOpen)
        ? <StudyRoom demoMode={__DEV__ && demoOpen} session={session} onExit={exitChat} />
        : <SignIn key={ticket ? 'student' : mode} mode={mode} ticket={ticket}
            address={address} onChangeAddress={setAddress} initialNotice={notice}
            onPaired={(url, nextTicket) => {
              setNotice('');
              setAddress(url);
              setTicket(nextTicket);
            }}
            onReconnect={message => {
              setNotice(message);
              setTicket('');
            }}
            onSignIn={nextSession => {
              setNotice('');
              setTicket('');
              if (__DEV__ && mode === 'demo') setDemoOpen(true);
              else {
                setAddress(nextSession.url);
                setSession(nextSession);
              }
            }}
            onSwitchMode={nextMode => {
              setNotice('');
              setMode(nextMode);
            }} />}
    </SafeAreaProvider>
  );
}

function StudyRoom({ demoMode, session, onExit }) {
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [inputHeight, setInputHeight] = useState(46);
  const [attachmentMenuOpen, setAttachmentMenuOpen] = useState(false);
  const [attachment, setAttachment] = useState(null);
  const [activeFile, setActiveFile] = useState('');
  const [attachmentError, setAttachmentError] = useState('');
  const [pickingAttachment, setPickingAttachment] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const list = useRef(null);
  const nearBottom = useRef(true);
  const conversationId = useRef(null);
  const request = useRef(null);
  const logoutRequest = useRef(null);
  const pickerRun = useRef(0);
  const nextTurn = useRef(0);
  const mounted = useRef(true);

  const sendDisabled = busy || loggingOut || pickingAttachment || (!draft.trim() && !attachment);

  function resetChat() {
    if (request.current || logoutRequest.current || pickingAttachment) return;
    pickerRun.current += 1;
    setMessages([]);
    setDraft('');
    setInputHeight(46);
    setError('');
    setAttachment(null);
    setActiveFile('');
    setAttachmentError('');
    setAttachmentMenuOpen(false);
    conversationId.current = null;
    nearBottom.current = true;
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current?.abort();
      logoutRequest.current?.abort();
      pickerRun.current += 1;
    };
  }, []);

  async function leaveChat() {
    if (demoMode) {
      onExit();
      return;
    }
    if (logoutRequest.current) return;
    const controller = new AbortController();
    logoutRequest.current = controller;
    setLoggingOut(true);
    request.current?.abort();
    let logoutNotice = '';
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      await logOut(session.url, session.token, controller.signal);
    } catch (problem) {
      if (problem.status !== 401) logoutNotice = 'You are logged out here. Tuddy could not confirm that the server ended the session.';
    } finally {
      clearTimeout(timeout);
      if (mounted.current) onExit(logoutNotice);
    }
  }

  async function chooseAttachment(source) {
    if (demoMode || pickingAttachment || logoutRequest.current || request.current) return;
    const run = ++pickerRun.current;
    setError('');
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

  async function submit() {
    if (sendDisabled || request.current || logoutRequest.current) return;
    const question = draft.trim() || 'Explain what’s in this file and walk me through the main points.';
    pickerRun.current += 1;
    setAttachmentMenuOpen(false);
    setAttachmentError('');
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
    const previous = messages;
    const controller = new AbortController();
    request.current = controller;
    const timeout = setTimeout(() => controller.abort(), 110000);
    const id = String(++nextTurn.current);
    setBusy(true);
    setError('');
    setAttachment(null);
    setDraft('');
    setInputHeight(46);
    nearBottom.current = true;
    setMessages([...previous,
      { id: `${id}-user`, role: 'user', content: question, filename: attachment?.name },
      { id, role: 'assistant', content: '', withFile: !!attachment },
    ]);
    try {
      const upload = attachment ? await encodeAttachment(attachment) : undefined;
      const response = await sendChat(session.url, session.token, conversationId.current, question, controller.signal, upload);
      if (mounted.current && !logoutRequest.current) {
        conversationId.current = response.conversationId;
        if (attachment) setActiveFile(attachment.name);
        setMessages(current => current.map(message =>
          message.id === id ? { ...message, content: formatTutorMath(response.reply) || response.reply } : message));
      }
    } catch (problem) {
      if (mounted.current && !logoutRequest.current) {
        if (problem.status === 401) {
          onExit(session.mode === 'pair' ? 'Reconnect with the latest code from your PC.' : 'Your session expired. Please log in again.');
          return;
        }
        setMessages(previous);
        setDraft(draft);
        setAttachment(attachment);
        setError(controller.signal.aborted ? 'The reply timed out. Try again shortly.' :
          problem.message || 'Could not reach Tuddy. Check the server and try again.');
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
            <Brand subtitle={demoMode ? 'Local demo' : session.mode === 'pair' ? 'Live AI' : 'Tuddy account'} />
            <View style={styles.headerActions}>
              <Pressable accessibilityRole="button" accessibilityLabel="Start a new chat"
                disabled={busy || pickingAttachment || loggingOut || (!messages.length && !attachment)}
                onPress={resetChat}
                style={[styles.headerButton, (!messages.length && !attachment || busy || pickingAttachment || loggingOut) && styles.disabled]}>
                <Text style={styles.secondaryButtonText}>New chat</Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Log out"
                disabled={loggingOut} accessibilityState={{ busy: loggingOut }} onPress={leaveChat}
                style={[styles.headerButton, loggingOut && styles.disabled]}>
                <Text style={styles.secondaryButtonText}>{loggingOut ? 'Logging out…' : 'Log out'}</Text>
              </Pressable>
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
                    <ActivityIndicator size="small" color={colors.forest} />
                    <Text style={styles.thinkingText}>{message.withFile ? 'Reading your file…' : 'Thinking…'}</Text>
                  </View> : message.role === 'user'
                    ? <>
                        {!!message.filename && <Text numberOfLines={2} style={styles.sentFile}>{message.filename}</Text>}
                        <Text selectable style={styles.userText}>{message.content}</Text>
                      </>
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
                    Ready to send · Add a question or tap Send.
                  </Text>
                </View>
                <Pressable accessibilityRole="button" accessibilityLabel="Remove selected file"
                  disabled={pickingAttachment || loggingOut} onPress={() => {
                    pickerRun.current += 1;
                    setError('');
                    setAttachment(null);
                    setAttachmentError('');
                  }} style={styles.attachmentRemove}>
                  <Text style={styles.attachmentActionText}>×</Text>
                </Pressable>
              </View>
            )}
            <View style={styles.composer}>
              {!demoMode && <Pressable accessibilityRole="button" accessibilityLabel="Add attachment"
                accessibilityState={{ expanded: attachmentMenuOpen }}
                disabled={busy || pickingAttachment || loggingOut}
                onPress={() => setAttachmentMenuOpen(value => !value)}
                style={[styles.attachmentButton, attachmentMenuOpen && styles.attachmentButtonOpen,
                  (busy || pickingAttachment || loggingOut) && styles.disabled]}>
                <Text style={styles.attachmentIcon}>+</Text>
              </Pressable>}
              <TextInput accessibilityLabel="Your question" placeholder={attachment ? 'Ask about this file…' : 'Ask a study question…'}
                placeholderTextColor={colors.muted} value={draft} onChangeText={setDraft}
                multiline editable={!busy && !loggingOut} maxLength={8000}
                onContentSizeChange={({ nativeEvent }) => setInputHeight(Math.min(130, Math.max(46, nativeEvent.contentSize.height)))}
                onKeyPress={Platform.OS === 'web' ? (event) => {
                  if (event.nativeEvent.key === 'Enter' && !event.nativeEvent.shiftKey) {
                    event.preventDefault(); submit();
                  }
                } : undefined}
                style={[styles.input, { height: inputHeight }]} />
              <Pressable accessibilityRole="button" accessibilityLabel="Send message"
                disabled={sendDisabled} onPress={submit}
                style={[styles.send, sendDisabled && styles.sendDisabled]}>
                <Text style={styles.sendText}>Send</Text>
              </Pressable>
            </View>
            <Text accessibilityLiveRegion="polite" numberOfLines={2} style={styles.footnote}>{demoMode ? 'Local demo · Sample replies · Chat is temporary'
              : busy ? 'Tuddy is replying…'
              : attachment ? 'Sending shares this file with OpenAI.'
              : activeFile ? 'In this chat: ' + activeFile
              : 'Chat history is temporary.'}</Text>
          </View>
        </View>
      </KeyboardAvoidingView>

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
  accountSwitch: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 10 },
  accountSwitchText: { color: colors.muted, fontSize: 14, textAlign: 'center' },
  successText: { padding: 10, borderRadius: 10, overflow: 'hidden', backgroundColor: colors.mint,
    color: colors.forest, fontSize: 14, lineHeight: 20 },
  changeConnection: { minHeight: 44, justifyContent: 'center', alignSelf: 'center', paddingHorizontal: 12 },
  changeConnectionText: { color: colors.muted, fontSize: 13, fontWeight: '600' },
  formHeading: { gap: 4, marginBottom: 2 },
  loginHeading: { color: colors.ink, fontSize: 25, lineHeight: 30, fontWeight: '800', letterSpacing: -0.6 },
  loginField: { gap: 6 },
  codeInput: { fontSize: 21, fontWeight: '600', letterSpacing: 3, textAlign: 'center' },
  serverSettings: { alignItems: 'stretch', gap: 6 },
  loginPrimary: { backgroundColor: colors.forest, borderRadius: 13, minHeight: 48,
    paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center', marginTop: 2 },
  signInAlternatives: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8,
    borderTopWidth: 1, borderColor: colors.rule },
  textButton: { minHeight: 44, alignSelf: 'flex-start', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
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
  sentFile: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.mint, marginBottom: 5 },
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
  formText: { fontSize: 14, lineHeight: 20, color: colors.muted },
  fieldLabel: { fontSize: 13, fontWeight: '700', color: colors.ink },
  addressInput: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 9, borderWidth: 1, borderColor: colors.fieldEdge,
    borderRadius: 12, fontSize: 16, color: colors.ink, backgroundColor: colors.white },
});

const markdownStyles = {
  body: { color: colors.forest, fontSize: 16, lineHeight: 23 },
  paragraph: { marginTop: 3, marginBottom: 5 },
  heading1: { color: colors.forest, fontSize: 20, lineHeight: 26, fontWeight: '700', marginTop: 8, marginBottom: 4 },
  heading2: { color: colors.forest, fontSize: 18, lineHeight: 24, fontWeight: '700', marginTop: 8, marginBottom: 4 },
  heading3: { color: colors.forest, fontSize: 17, lineHeight: 23, fontWeight: '700', marginTop: 8, marginBottom: 4 },
  hr: { height: 1, backgroundColor: colors.rule, marginVertical: 10 },
  code_inline: { color: colors.forest, backgroundColor: colors.paper, borderRadius: 3, fontSize: 14 },
  fence: { color: colors.forest, backgroundColor: colors.paper, borderColor: colors.rule, fontSize: 13 },
  link: { color: colors.forest }
};
