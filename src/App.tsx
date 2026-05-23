import React, { useState, useEffect, useRef } from 'react';
import { 
  Menu, X, Plus, LogIn, LogOut, Send, Bot, User as UserIcon, 
  Sparkles, ShieldCheck, QrCode, ArrowUpRight, Copy, Check, MessageSquare, Trash2, ArrowRight, FileText
} from 'lucide-react';
import { loginWithGoogle, logoutUser, db, isFirebaseReady, handleFirestoreError, OperationType } from './firebase';
import { UserProfile, ChatSession, Message, ThoughtStep } from './types';
import Markdown from './components/Markdown';
import ThoughtProcess from './components/ThoughtProcess';
import PaymentModal from './components/PaymentModal';
import FileAttachment from './components/FileAttachment';

// Firebase Firestore methods safely bound
import { doc, setDoc, getDoc, collection, getDocs, query, where, orderBy, deleteDoc, addDoc } from 'firebase/firestore';

export default function App() {
  // Sidebar collapsible state
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  
  // Custom states
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [profile, setProfile] = useState<UserProfile>({
    uid: 'guest_user',
    email: '',
    displayName: 'Pengguna Tamu',
    isPro: false,
    promptCount: 0,
    lastPromptDate: new Date().toDateString()
  });

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  
  // Input states
  const [input, setInput] = useState('');
  const [attachedFile, setAttachedFile] = useState<any>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [activeThoughtSteps, setActiveThoughtSteps] = useState<ThoughtStep[]>([]);
  
  // Payment Modal controllers
  const [isPaywallOpen, setIsPaywallOpen] = useState(false);
  
  // Reference for message scroll lock
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // 1. Initial mounting logic
  useEffect(() => {
    // Check if mock logged in
    const cachedMock = localStorage.getItem('mock_user');
    if (cachedMock) {
      const userObj = JSON.parse(cachedMock);
      setCurrentUser(userObj);
      loadUserProfile(userObj.uid, userObj);
    } else {
      loadUserProfile('guest_user', null);
    }
  }, []);

  // 2. Load User profile (from Firestore if ready, else from LocalStorage)
  const loadUserProfile = async (uid: string, rawUser: any) => {
    const today = new Date().toDateString();
    
    if (isFirebaseReady && db && uid !== 'guest_user') {
      try {
        const userRef = doc(db, 'users', uid);
        let userSnap;
        try {
          userSnap = await getDoc(userRef);
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, `users/${uid}`);
          return;
        }
        
        if (userSnap.exists()) {
          const data = userSnap.data() as UserProfile;
          // Quota dates tracking reset
          if (data.lastPromptDate !== today) {
            const updated = { ...data, promptCount: 0, lastPromptDate: today };
            try {
              await setDoc(userRef, updated);
            } catch (err) {
              handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
            }
            setProfile(updated);
          } else {
            setProfile(data);
          }
        } else {
          // Create initial DB profile
          const initialProfile: UserProfile = {
            uid,
            email: rawUser?.email || '',
            displayName: rawUser?.displayName || 'Pengguna',
            isPro: false,
            promptCount: 0,
            lastPromptDate: today
          };
          try {
            await setDoc(userRef, initialProfile);
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
          }
          setProfile(initialProfile);
        }
      } catch (err) {
        console.warn("Firestore user read error, using LocalStorage backup: ", err);
        fallbackLocalProfile(uid, rawUser);
      }
    } else {
      fallbackLocalProfile(uid, rawUser);
    }
  };

  const fallbackLocalProfile = (uid: string, rawUser: any) => {
    const today = new Date().toDateString();
    const stored = localStorage.getItem(`profile_${uid}`);
    if (stored) {
      const data = JSON.parse(stored) as UserProfile;
      if (data.lastPromptDate !== today) {
        const updated = { ...data, promptCount: 0, lastPromptDate: today };
        localStorage.setItem(`profile_${uid}`, JSON.stringify(updated));
        setProfile(updated);
      } else {
        setProfile(data);
      }
    } else {
      const initialProfile: UserProfile = {
        uid,
        email: rawUser?.email || 'guest@companion.ai',
        displayName: rawUser?.displayName || 'Pengguna Tamu',
        isPro: false,
        promptCount: 0,
        lastPromptDate: today
      };
      localStorage.setItem(`profile_${uid}`, JSON.stringify(initialProfile));
      setProfile(initialProfile);
    }
  };

  // Update profile metrics (quota deduction, etc)
  const saveProfileUpdates = async (updated: UserProfile) => {
    setProfile(updated);
    if (isFirebaseReady && db && updated.uid !== 'guest_user') {
      try {
        await setDoc(doc(db, 'users', updated.uid), updated);
      } catch (err) {
        console.error("Firestore user profile save error:", err);
        handleFirestoreError(err, OperationType.WRITE, `users/${updated.uid}`);
      }
    }
    localStorage.setItem(`profile_${updated.uid}`, JSON.stringify(updated));
  };

  // 3. Load Chat History Sessions
  useEffect(() => {
    loadSessions();
  }, [profile.uid]);

  const loadSessions = async () => {
    const uid = profile.uid;
    if (isFirebaseReady && db && uid !== 'guest_user') {
      try {
        const chatsRef = collection(db, 'chats');
        const q = query(chatsRef, where('userId', '==', uid));
        let snap;
        try {
          snap = await getDocs(q);
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, 'chats');
          return;
        }
        const list: ChatSession[] = [];
        snap.forEach(docSnap => {
          list.push(docSnap.data() as ChatSession);
        });
        
        // Sort DESC
        list.sort((a,b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        setSessions(list);
        if (list.length > 0 && !activeSessionId) {
          handleSelectSession(list[0].id);
        }
      } catch (err) {
        console.warn("Firestore loading chats error, loading LocalStorage backup:", err);
        loadLocalSessions(uid);
      }
    } else {
      loadLocalSessions(uid);
    }
  };

  const loadLocalSessions = (uid: string) => {
    const stored = localStorage.getItem(`sessions_${uid}`);
    if (stored) {
      const list = JSON.parse(stored) as ChatSession[];
      list.sort((a,b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      setSessions(list);
      if (list.length > 0 && !activeSessionId) {
        handleLocalSelectSession(list[0].id, list);
      }
    } else {
      setSessions([]);
      setActiveSessionId(null);
      setMessages([]);
    }
  };

  // 4. Selections & Loading Messages
  const handleSelectSession = async (chatId: string) => {
    setActiveSessionId(chatId);
    if (isFirebaseReady && db && profile.uid !== 'guest_user') {
      try {
        const messagesRef = collection(db, 'chats', chatId, 'messages');
        let snap;
        try {
          snap = await getDocs(messagesRef);
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, `chats/${chatId}/messages`);
          return;
        }
        const list: Message[] = [];
        snap.forEach(docSnap => {
          list.push(docSnap.data() as Message);
        });
        list.sort((a,b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
        setMessages(list);
      } catch (err) {
        console.error("Firestore loading messages error, loading local details:", err);
        loadLocalMessages(chatId);
      }
    } else {
      loadLocalMessages(chatId);
    }
  };

  const handleLocalSelectSession = (chatId: string, currentSessionList?: ChatSession[]) => {
    setActiveSessionId(chatId);
    const stored = localStorage.getItem(`messages_${chatId}`);
    if (stored) {
      const list = JSON.parse(stored) as Message[];
      list.sort((a,b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
      setMessages(list);
    } else {
      setMessages([]);
    }
  };

  const loadLocalMessages = (chatId: string) => {
    const stored = localStorage.getItem(`messages_${chatId}`);
    if (stored) {
      const list = JSON.parse(stored) as Message[];
      list.sort((a,b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
      setMessages(list);
    } else {
      setMessages([]);
    }
  };

  // Scroll to bottom when messages list modifies
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, activeThoughtSteps]);

  // LOGIN TRIGGER
  const handleLogin = async () => {
    const result = await loginWithGoogle();
    if (result) {
      setCurrentUser(result.user);
      loadUserProfile(result.user.uid, result.user);
    }
  };

  // LOGOUT TRIGGER
  const handleLogout = async () => {
    await logoutUser();
    setCurrentUser(null);
    setProfile({
      uid: 'guest_user',
      email: '',
      displayName: 'Pengguna Tamu',
      isPro: false,
      promptCount: 0,
      lastPromptDate: new Date().toDateString()
    });
    setSessions([]);
    setActiveSessionId(null);
    setMessages([]);
  };

  // CREATING NEW CHAT THREAD
  const handleNewChat = async () => {
    const chatId = `chat_${Date.now()}`;
    const newSession: ChatSession = {
      id: chatId,
      userId: profile.uid,
      title: 'Chat Baru',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const updatedSessions = [newSession, ...sessions];
    setSessions(updatedSessions);
    setActiveSessionId(chatId);
    setMessages([]);

    // Save Thread
    if (isFirebaseReady && db && profile.uid !== 'guest_user') {
      try {
        await setDoc(doc(db, 'chats', chatId), newSession);
      } catch (err) {
        console.error("Firestore chat save error:", err);
        handleFirestoreError(err, OperationType.WRITE, `chats/${chatId}`);
      }
    }
    localStorage.setItem(`sessions_${profile.uid}`, JSON.stringify(updatedSessions));
  };

  // DELETING CHAT THREAD
  const handleDeleteChat = async (e: React.MouseEvent, chatId: string) => {
    e.stopPropagation();
    const filtered = sessions.filter(s => s.id !== chatId);
    setSessions(filtered);
    localStorage.setItem(`sessions_${profile.uid}`, JSON.stringify(filtered));
    localStorage.removeItem(`messages_${chatId}`);

    if (activeSessionId === chatId) {
      if (filtered.length > 0) {
        setActiveSessionId(filtered[0].id);
        loadLocalMessages(filtered[0].id);
      } else {
        setActiveSessionId(null);
        setMessages([]);
      }
    }

    if (isFirebaseReady && db && profile.uid !== 'guest_user') {
      try {
        await deleteDoc(doc(db, 'chats', chatId));
      } catch (err) {
        console.error("Firestore chat delete error:", err);
        handleFirestoreError(err, OperationType.DELETE, `chats/${chatId}`);
      }
    }
  };

  // EXECUTING SEND MESSAGE
  const handleSendMessage = async (textToSend?: string) => {
    const promptText = textToSend || input;
    if (!promptText.trim() && !attachedFile) return;

    // Check Free Quota Restrictions
    if (!profile.isPro && profile.promptCount >= 300) {
      setIsPaywallOpen(true);
      return;
    }

    setIsGenerating(true);
    setInput('');

    // Ensure session ID is established, else create one automatically
    let currentChatId = activeSessionId;
    if (!currentChatId) {
      currentChatId = `chat_${Date.now()}`;
      const newSession: ChatSession = {
        id: currentChatId,
        userId: profile.uid,
        title: promptText.slice(0, 30) + (promptText.length > 30 ? '...' : ''),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      
      const newSessionsList = [newSession, ...sessions];
      setSessions(newSessionsList);
      setActiveSessionId(currentChatId);

      if (isFirebaseReady && db && profile.uid !== 'guest_user') {
        try {
          await setDoc(doc(db, 'chats', currentChatId), newSession);
        } catch (err) {
          console.error("Firestore automatic path registration failure:", err);
          handleFirestoreError(err, OperationType.WRITE, `chats/${currentChatId}`);
        }
      }
      localStorage.setItem(`sessions_${profile.uid}`, JSON.stringify(newSessionsList));
    } else {
      // Update existing chat title if was "Chat Baru"
      const activeSes = sessions.find(s => s.id === currentChatId);
      if (activeSes && activeSes.title === 'Chat Baru') {
        activeSes.title = promptText.slice(0, 30) + (promptText.length > 30 ? '...' : '');
        setSessions([...sessions]);
        localStorage.setItem(`sessions_${profile.uid}`, JSON.stringify(sessions));
        if (isFirebaseReady && db && profile.uid !== 'guest_user') {
          try {
            await setDoc(doc(db, 'chats', currentChatId), activeSes);
          } catch (e) {
            console.error("Firestore title renew failure:", e);
            handleFirestoreError(e, OperationType.WRITE, `chats/${currentChatId}`);
          }
        }
      }
    }

    // Store current attachment safely so we can send it in API call
    const currentAttachment = attachedFile;

    // Attach File label if any for visual context in user chat
    const visiblePrompt = currentAttachment 
      ? `📎 **${currentAttachment.name}** (${currentAttachment.size})\n\n${promptText}`
      : promptText;

    const userMsgId = `msg_${Date.now()}`;
    const newUserMessage: Message = {
      id: userMsgId,
      role: 'user',
      text: visiblePrompt,
      createdAt: new Date().toISOString()
    };

    const updatedMsgs = [...messages, newUserMessage];
    setMessages(updatedMsgs);
    setAttachedFile(null); // clear file preview once read

    // Deduct user quota
    const newPromptCount = profile.promptCount + 1;
    const updatedProfileStats = { ...profile, promptCount: newPromptCount };
    await saveProfileUpdates(updatedProfileStats);

    // Save User message
    saveMessage(currentChatId, newUserMessage, updatedMsgs);

    // Check if it's a complex task for task automation
    const txtLower = promptText.toLowerCase();
    let simulatedStepsTemplates: string[] | null = null;
    if (txtLower.includes("skrip video")) {
      simulatedStepsTemplates = [
        "⚙️ Mimir sedang menganalisis perintah pembuatan skrip video...",
        "🌐 Membuka modul pencarian web untuk referensi audio visual & tren video terbaru...",
        "🎬 Merancang alur pembuka (hook), isi, dan ajakan aksi (Call to Action)...",
        "📄 Menyusun naskah video lengkap dengan arahan visual dan audio...",
        "📝 Memverifikasi ketepatan tone of voice dan gaya penyampaian..."
      ];
    } else if (txtLower.includes("riset pasar")) {
      simulatedStepsTemplates = [
        "⚙️ Mimir sedang menganalisis perintah riset pasar...",
        "🌐 Membuka modul pencarian web untuk mengumpulkan data demografis, tren, dan pasar aktual...",
        "📊 Mengolah metrik pasar, ukuran industri, serta prospek pertumbuhan...",
        "📄 Memetakan peluang pasar dan hambatan masuk bagi pemain baru...",
        "📝 Menyusun rekomendasi strategi penetrasi pasar berbasis data..."
      ];
    } else if (txtLower.includes("analisis kompetitor")) {
      simulatedStepsTemplates = [
        "⚙️ Mimir menganalisis brand/kompetitor yang ditargetkan...",
        "🌐 Melakukan pencarian mendalam terhadap taktik pemasaran dan lini produk kompetitor...",
        "🔍 Melakukan analisis SWOT (Strengths, Weaknesses, Opportunities, Threats) kompetitor utama...",
        "📄 Mengidentifikasi celah pasar (market gap) yang bisa dimanfaatkan...",
        "📝 Merangkum keunggulan kompetitif (unique selling proposition) untuk produk Anda..."
      ];
    } else if (txtLower.includes("rencana bisnis")) {
      simulatedStepsTemplates = [
        "⚙️ Mimir sedang menganalisis perintah perencanaan bisnis strategis...",
        "🌐 Membuka modul pencarian web untuk mereferensikan model bisnis sejenis yang sukses...",
        "📊 Merancang proyeksi keuangan, target audiens, dan proposisi nilai...",
        "📄 Menyusun strategi operasional, rencana pemasaran, dan analisis risiko...",
        "📝 Menyusun eksekutif summary dan dokumen rencana bisnis komprehensif..."
      ];
    }

    // Initialize thought processes to show AI starts analyzing
    const initialThinkingSteps: ThoughtStep[] = simulatedStepsTemplates
      ? [{ text: simulatedStepsTemplates[0], status: 'running', timestamp: new Date().toLocaleTimeString() }]
      : [
          { text: "💡 Membuka decoder pemikiran kognitif...", status: 'success', timestamp: new Date().toLocaleTimeString() },
          { text: "🧠 Merumuskan pohon penalaran (Decision Reasoning Tree)...", status: 'running', timestamp: new Date().toLocaleTimeString() }
        ];
    setActiveThoughtSteps(initialThinkingSteps);

    try {
      let responseData: any = null;
      let finalThoughtSteps = initialThinkingSteps;

      if (simulatedStepsTemplates) {
        // 1. KICK OFF FETCH PROMISE IN BACKGROUND
        const apiPromise = fetch('/api/gemini/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: promptText || "Uraikan atau analisa berkas/gambar ini",
            history: updatedMsgs.slice(-6).map(m => ({ role: m.role, text: m.text })),
            file: currentAttachment ? {
              mimeType: currentAttachment.type,
              data: currentAttachment.base64,
              name: currentAttachment.name
            } : undefined
          })
        });

        // 2. RUN SEQUENTIAL LOGS PROGRESS WITH DELAY
        let stepsAccumulator: ThoughtStep[] = [
          { text: simulatedStepsTemplates[0], status: 'running', timestamp: new Date().toLocaleTimeString() }
        ];
        setActiveThoughtSteps([...stepsAccumulator]);

        for (let i = 0; i < simulatedStepsTemplates.length; i++) {
          // Delay for each simulated step
          await new Promise(resolve => setTimeout(resolve, i === 0 ? 1000 : 1200));

          // Set active step i to success
          stepsAccumulator[i].status = 'success';
          stepsAccumulator[i].timestamp = new Date().toLocaleTimeString();

          // Push the next one as running if exists
          if (i < simulatedStepsTemplates.length - 1) {
            stepsAccumulator.push({
              text: simulatedStepsTemplates[i + 1],
              status: 'running',
              timestamp: new Date().toLocaleTimeString()
            });
          }
          setActiveThoughtSteps([...stepsAccumulator]);
        }

        // 3. AWAIT AND GET RESPONSE FROM THE API PROMISE
        const response = await apiPromise;
        if (!response.ok) {
          throw new Error("API server returned internal failure code.");
        }
        responseData = await response.json();
        finalThoughtSteps = [...stepsAccumulator];
      } else {
        // Standard non-complex request
        const response = await fetch('/api/gemini/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: promptText || "Uraikan atau analisa berkas/gambar ini",
            history: updatedMsgs.slice(-6).map(m => ({ role: m.role, text: m.text })),
            file: currentAttachment ? {
              mimeType: currentAttachment.type,
              data: currentAttachment.base64,
              name: currentAttachment.name
            } : undefined
          })
        });

        if (!response.ok) {
          throw new Error("API server returned internal failure code.");
        }

        responseData = await response.json();
        finalThoughtSteps = responseData.thoughtSteps || [];
      }

      // Resolve thought process
      setActiveThoughtSteps(finalThoughtSteps);

      const aiMsgId = `msg_${Date.now() + 1}`;
      const newModelMessage: Message = {
        id: aiMsgId,
        role: 'model',
        text: responseData.text,
        thoughtProcess: finalThoughtSteps,
        groundingSources: responseData.groundingSources,
        createdAt: new Date().toISOString()
      };

      const finalMsgs = [...updatedMsgs, newModelMessage];
      setMessages(finalMsgs);
      saveMessage(currentChatId, newModelMessage, finalMsgs);

    } catch (err: any) {
      console.error("AI Communication Failure:", err);
      
      const errorThinkingSteps: ThoughtStep[] = [
        ...initialThinkingSteps,
        { text: "❌ Kegagalan kognitif eksternal dialami selama reasoning.", status: 'info', timestamp: new Date().toLocaleTimeString() }
      ];
      setActiveThoughtSteps(errorThinkingSteps);

      const aiMsgId = `msg_${Date.now() + 1}`;
      const newModelMessage: Message = {
        id: aiMsgId,
        role: 'model',
        text: `### Maaf, agen kognitif mengalami hambatan.\n\nDetail Kesalahan: \`${err?.message || 'Server overload'}\`.\n\nCobalah untuk mengirim ulang pesan, atau gunakan model simulasi lokal gratis.`,
        thoughtProcess: errorThinkingSteps,
        createdAt: new Date().toISOString()
      };

      const finalMsgs = [...updatedMsgs, newModelMessage];
      setMessages(finalMsgs);
      saveMessage(currentChatId, newModelMessage, finalMsgs);
    } finally {
      setIsGenerating(false);
      setActiveThoughtSteps([]);
    }
  };

  const saveMessage = async (chatId: string, msg: Message, allMsgs: Message[]) => {
    // Save to LocalStorage
    localStorage.setItem(`messages_${chatId}`, JSON.stringify(allMsgs));
    
    // Save to Firestore
    if (isFirebaseReady && db && profile.uid !== 'guest_user') {
      try {
        await setDoc(doc(db, 'chats', chatId, 'messages', msg.id), msg);
      } catch (err) {
        console.error("Firestore message write error:", err);
        handleFirestoreError(err, OperationType.WRITE, `chats/${chatId}/messages/${msg.id}`);
      }
    }
  };

  const handlePaymentSuccess = () => {
    const updated = { ...profile, isPro: true };
    saveProfileUpdates(updated);
  };

  return (
    <div id="app-root" className="flex h-screen bg-white text-[#1f1f1f] overflow-hidden font-sans selection:bg-[#d3e3fd]">
      
      {/* 1. LEFT SIDEBAR (COLLAPSIBLE) */}
      {isSidebarOpen && (
        <aside className="w-[280px] bg-[#f0f4f9] flex-shrink-0 flex flex-col border-r border-[#dce1e7] transition-all h-full">
          {/* Sidebar Area Header */}
          <div className="flex items-center justify-between p-4 px-5 border-b border-[#dce1e7]">
            <span className="text-lg font-semibold tracking-tight text-zinc-900">Mimir</span>
            <button 
              onClick={() => setIsSidebarOpen(false)}
              className="p-1.5 px-3 text-[#444746] hover:bg-[#e1e5ea] rounded-full transition-colors text-xs flex items-center cursor-pointer font-medium"
            >
              Sembunyikan
            </button>
          </div>

          {/* New Chat CTA Button */}
          <div className="p-4 shrink-0">
            <button
              onClick={handleNewChat}
              className="flex items-center gap-3 bg-[#dde3ea] hover:bg-[#d3d9e0] text-[#444746] py-3 px-4 rounded-full w-full transition-all text-sm font-medium cursor-pointer shadow-sm group"
            >
              <Plus className="w-5 h-5 text-[#444746] group-hover:rotate-90 transition-transform" />
              <span>Chat Baru</span>
            </button>
          </div>

          {/* Scrollable list of chats sessions history */}
          <div className="flex-1 overflow-y-auto px-3 space-y-1 py-1">
            <span className="px-4 text-[11px] font-bold text-[#444746] uppercase tracking-wider mb-2 mt-4 block">Terbaru</span>
            {sessions.length === 0 ? (
              <p className="text-[11px] text-zinc-500 text-center py-6 block font-mono">Kosong</p>
            ) : (
              sessions.map(ses => (
                <div
                  key={ses.id}
                  onClick={() => handleSelectSession(ses.id)}
                  className={`w-full group flex items-center justify-between px-4 py-2 hover:bg-[#e1e5ea] rounded-full text-sm cursor-pointer truncate transition-all ${
                    activeSessionId === ses.id 
                    ? 'bg-[#e1e5ea] text-zinc-950 font-medium' 
                    : 'text-[#444746] hover:text-zinc-900 hover:bg-[#e1e5ea]/50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <MessageSquare className={`w-4 h-4 shrink-0 ${activeSessionId === ses.id ? 'text-[#0b57d0]' : 'text-[#444746]'}`} />
                    <span className="truncate">{ses.title}</span>
                  </div>
                  <button
                    onClick={(e) => handleDeleteChat(e, ses.id)}
                    className="p-1 rounded opacity-0 group-hover:opacity-100 text-zinc-500 hover:text-red-650 hover:bg-zinc-200 transition-all cursor-pointer"
                    title="Hapus chat"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>

          {/* Pricing and Daily limit monitoring card */}
          <div className="border-t border-[#dce1e7] p-4 flex flex-col gap-3">
            <div className="px-4">
              <div className="flex justify-between text-[11px] font-medium text-[#444746] mb-1">
                <span>KUOTA GRATIS</span>
                <span>
                  {profile.isPro ? "Unlimited (PRO)" : `${profile.promptCount} / 300`}
                </span>
              </div>
              <div className="w-full bg-[#dde3ea] h-1.5 rounded-full overflow-hidden">
                <div 
                  className="bg-[#0b57d0] h-full rounded-full transition-all"
                  style={{ width: profile.isPro ? '100%' : `${(profile.promptCount / 300) * 100}%` }}
                />
              </div>
            </div>

            {!profile.isPro ? (
              // Non-pro CTA banner
              <button
                onClick={() => setIsPaywallOpen(true)}
                className="flex items-center gap-3 px-4 py-2.5 text-sm text-[#0b57d0] font-medium hover:bg-[#e1e5ea] rounded-full transition-colors cursor-pointer w-full text-left"
              >
                <Sparkles className="w-[18px] h-[18px]" />
                <span>Upgrade ke Pro</span>
              </button>
            ) : (
              // Active Premium state badge
              <div className="px-4 py-2 text-sm text-amber-600 font-semibold bg-amber-500/10 rounded-full flex items-center justify-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-500" />
                <span>PRO AKTIF</span>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* 2. CHAT PANEL RIGHT AREA */}
      <main className="flex-1 flex flex-col relative h-full bg-white">
        
        {/* Top Navbar */}
        <header className="h-16 flex items-center justify-between px-6 shrink-0 border-b border-[#f0f4f9]">
          <div className="flex items-center gap-3">
            {!isSidebarOpen && (
              <button
                onClick={() => setIsSidebarOpen(true)}
                className="p-2 hover:bg-[#e1e5ea] rounded-full transition-colors cursor-pointer"
              >
                <Menu className="w-5 h-5 text-[#444746]" />
              </button>
            )}
            <div className="flex items-center gap-2">
              <span className="text-[#444746] font-medium">Mimir v2.0</span>
              <span className="bg-[#0b57d0] text-white text-[10px] px-1.5 rounded font-bold">GMNI-PRO</span>
            </div>
          </div>

          {/* User Sign In and Profile */}
          <div className="flex items-center gap-4 font-sans">
            {!currentUser ? (
              <button
                onClick={handleLogin}
                className="flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-full border border-[#dde3ea] hover:bg-[#f0f4f9] text-[#0b57d0] bg-white transition-all cursor-pointer shadow-sm hover:border-[#c4c7c5]"
              >
                <LogIn className="w-3.5 h-3.5 text-[#0b57d0]" />
                <span>Google Sign In</span>
              </button>
            ) : (
              <div className="flex items-center gap-3">
                {currentUser.photoURL ? (
                  <img src={currentUser.photoURL} alt="Profile" className="w-8 h-8 rounded-full bg-[#a8c7fa] border border-white shadow-sm object-cover" referrerPolicy="no-referrer" />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-[#a8c7fa] flex items-center justify-center text-[#0b57d0] font-bold text-xs border border-white shadow-sm font-sans uppercase">
                    {currentUser.displayName ? currentUser.displayName[0] : 'U'}
                  </div>
                )}
                <span className="text-xs text-zinc-700 font-semibold hidden md:inline">{currentUser.displayName}</span>
                <button
                  onClick={handleLogout}
                  className="p-2 rounded-full hover:bg-[#f0f4f9] text-[#444746] hover:text-zinc-855 transition-colors cursor-pointer"
                  title="Keluar"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Message Thread Scroll view */}
        <div className="flex-1 overflow-y-auto px-6 py-8 md:px-8 space-y-6 pb-36">
          {messages.length === 0 ? (
            // Full pristine visual splash landing - Clean Minimalism
            <div className="max-w-3xl w-full mx-auto px-2 flex flex-col justify-center py-12">
              <div className="mb-8">
                <h1 className="text-5xl font-medium bg-gradient-to-r from-[#4285f4] via-[#9b72cb] to-[#d96570] bg-clip-text text-transparent pb-3 leading-tight font-sans">
                  Halo, {currentUser?.displayName || 'Sahabat'}.
                </h1>
                <p className="text-4xl text-[#c4c7c5] font-medium leading-tight font-sans">
                  Ada yang bisa saya bantu selesaikan hari ini?
                </p>
              </div>

              {/* Grid placeholder templates */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 max-w-2xl font-sans">
                <button
                  onClick={() => handleSendMessage("Analisis tren teknologi AI di tahun ini menggunakan Search Grounding.")}
                  className="bg-[#f8fafd] border border-[#edf2fa] hover:bg-[#f0f4f9] text-left p-4 rounded-2xl flex items-start gap-4 transition-all hover:border-[#dde3ea] shadow-sm cursor-pointer group animate-fade-in"
                >
                  <div className="p-2.5 bg-[#0b57d0]/10 text-[#0b57d0] rounded-xl shrink-0 group-hover:bg-[#0b57d0]/20">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="font-semibold text-zinc-800 text-xs block leading-none mb-1">Pencarian Grounding</span>
                    <span className="text-[11px] text-zinc-500">Menganalisis pencarian web secara real time.</span>
                  </div>
                </button>

                <button
                  onClick={() => handleSendMessage("Buat fungsi TypeScript dengan validasi strict untuk input data form user.")}
                  className="bg-[#f8fafd] border border-[#edf2fa] hover:bg-[#f0f4f9] text-left p-4 rounded-2xl flex items-start gap-4 transition-all hover:border-[#dde3ea] shadow-sm cursor-pointer group animate-fade-in"
                >
                  <div className="p-2.5 bg-[#0b57d0]/10 text-[#0b57d0] rounded-xl shrink-0 group-hover:bg-[#0b57d0]/20">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <span className="font-semibold text-zinc-800 text-xs block leading-none mb-1">Rancang Kode TS</span>
                    <span className="text-[11px] text-zinc-500">Sintaksis rapi dengan modularitas penuh.</span>
                  </div>
                </button>
              </div>
            </div>
          ) : (
            // Message List View
            <div className="max-w-3xl mx-auto space-y-6">
              {messages.map((msg, idx) => (
                <div key={msg.id} className="fade-in">
                  {msg.role === 'user' ? (
                    // User query block
                    <div className="flex items-start gap-3 justify-end font-sans">
                      <div className="max-w-[85%] bg-[#f0f4f9] border border-transparent rounded-2xl px-4 py-3 text-zinc-900 text-sm shadow-sm font-sans">
                        <p className="whitespace-pre-wrap">{msg.text}</p>
                      </div>
                      <div className="w-8 h-8 rounded-full bg-[#a8c7fa] flex items-center justify-center text-[#0b57d0] font-bold border border-white shadow-sm shrink-0 uppercase text-xs">
                        {currentUser?.displayName ? currentUser.displayName[0] : 'U'}
                      </div>
                    </div>
                  ) : (
                    // Agent answer layout with expander thought steps inside
                    <div className="flex items-start gap-4 font-sans">
                      <div className="w-8 h-8 rounded-full bg-[#dde3ea] text-[#0b57d0] flex items-center justify-center font-bold text-xs shrink-0 select-none border border-white shadow-sm">
                        AI
                      </div>
                      <div className="flex-1 space-y-3 min-w-0">
                        
                        {/* Display sequential plan metrics if present */}
                        {msg.thoughtProcess && msg.thoughtProcess.length > 0 && (
                          <ThoughtProcess steps={msg.thoughtProcess} />
                        )}

                        <div className="text-zinc-800">
                          <Markdown content={msg.text} />
                        </div>

                        {msg.groundingSources && msg.groundingSources.length > 0 && (
                          <div className="mt-4 pt-3 border-t border-[#f0f4f9] space-y-2">
                            <span className="text-[10px] font-bold text-[#444746] tracking-wider uppercase block">Sumber Referensi Web (Google Search Grounding):</span>
                            <div className="flex flex-wrap gap-2">
                              {msg.groundingSources.map((source, sIdx) => (
                                <a 
                                  key={sIdx}
                                  href={source.uri}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#f0f4f9] hover:bg-[#e1e5ea] text-xs font-medium text-[#0b57d0] rounded-full border border-[#dce1e7] transition-colors cursor-pointer"
                                >
                                  <span>{source.title}</span>
                                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                                </a>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {/* Dynamic thinking steps for the active streaming/thinking state */}
              {isGenerating && activeThoughtSteps && activeThoughtSteps.length > 0 && (
                <div className="flex items-start gap-4 fade-in">
                  <div className="w-8 h-8 rounded-full bg-[#dde3ea] text-[#0b57d0] flex items-center justify-center font-bold text-xs shrink-0 select-none border border-white shadow-sm animate-pulse">
                    AI
                  </div>
                  <div className="flex-1 min-w-0">
                    <ThoughtProcess steps={activeThoughtSteps} />
                    <div className="flex items-center gap-2 text-[#0b57d0] text-xs px-2 animate-pulse mb-4">
                      <span>Sedang menulis kesimpulan...</span>
                    </div>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        {/* 3. FLOATING COGNITIVE INPUT BAR KAPSUL - Modern absolute overlay bottom-8 */}
        <div className="absolute bottom-8 left-0 right-0 flex justify-center px-6 pointer-events-none z-10">
          <div className="max-w-[760px] w-full pointer-events-auto flex flex-col items-center">
            
            {/* Thumbnail preview right above the input bar before sending */}
            {attachedFile && (
              <div className="w-full mb-3 flex justify-start animate-fade-in pl-4">
                <div className="relative group bg-[#f0f4f9] border border-[#dce1e7] p-2 rounded-2xl flex items-center gap-3 shadow-md max-w-full">
                  {/* Cancel/Remove Button (X) */}
                  <button
                    type="button"
                    onClick={() => setAttachedFile(null)}
                    className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-red-500 hover:bg-red-600 text-white flex items-center justify-center shadow transition-all cursor-pointer z-10"
                    title="Batalkan pilihan file"
                  >
                    <X className="w-3 h-3" />
                  </button>
                  
                  {/* File Thumbnail or Type Specific Icon */}
                  {attachedFile.previewUrl ? (
                    <img
                      src={attachedFile.previewUrl}
                      alt="Pratinjau Gambar"
                      className="w-12 h-12 rounded-xl object-cover border border-[#c4c7c5] shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-[#dde3ea] flex items-center justify-center text-[#444746] border border-[#c4c7c5] shrink-0">
                      <FileText className="w-5 h-5 text-[#0b57d0]" />
                    </div>
                  )}
                  
                  <div className="text-left font-sans pr-2 overflow-hidden">
                    <p className="text-xs font-semibold text-zinc-900 truncate max-w-[180px] sm:max-w-[300px]">
                      {attachedFile.name}
                    </p>
                    <p className="text-[10px] text-zinc-500 font-mono font-medium">
                      {attachedFile.size} • {attachedFile.type?.split('/')[1]?.toUpperCase() || 'BERKAS'}
                    </p>
                  </div>
                </div>
              </div>
            )}
            
            {/* Input Capsule element */}
            <div className="w-full bg-[#f0f4f9] border border-transparent shadow-md rounded-full p-2 pl-3 focus-within:bg-white focus-within:shadow-xl focus-within:border-[#dde3ea] transition-all flex items-center gap-2">
              <div className="flex items-center gap-1 shrink-0">
                <FileAttachment 
                  attachedFile={attachedFile} 
                  onAttach={(file) => setAttachedFile(file)} 
                />
              </div>

              {/* Text Input area */}
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handleSendMessage();
                  }
                }}
                placeholder={
                  profile.isPro 
                    ? "Tanyakan apa saja kepada Agent..." 
                    : `Tanyakan kepada Agent... (${300 - profile.promptCount} kuota gratis tersisa)`
                }
                disabled={isGenerating}
                className="flex-1 bg-transparent border-none outline-none px-4 text-sm text-[#1f1f1f] placeholder-[#444746]"
              />

              {/* Execute Trigger button */}
              <div className="flex items-center shrink-0">
                <button
                  type="button"
                  onClick={() => handleSendMessage()}
                  disabled={isGenerating || (!input.trim() && !attachedFile)}
                  className={`flex items-center justify-center w-10 h-10 rounded-full transition-colors cursor-pointer ${
                    (input.trim() || attachedFile) && !isGenerating
                      ? 'bg-[#0b57d0] text-white hover:bg-[#0842a0] shadow-sm'
                      : 'bg-[#dde3ea] text-[#444746]'
                  }`}
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Disclaimer text */}
            <p className="text-center text-[11px] text-[#444746] mt-4">
              Mimir dapat melakukan kesalahan. Pertimbangkan untuk memeriksa informasi penting.
            </p>
          </div>
        </div>

      </main>

      {/* 4. PREMIUM UPGRADE TRIGGER OVERLAY DISPLAY */}
      <PaymentModal 
        isOpen={isPaywallOpen}
        onClose={() => setIsPaywallOpen(false)}
        onPaymentSuccess={handlePaymentSuccess}
      />

    </div>
  );
}

