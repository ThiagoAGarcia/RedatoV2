const socket = io()

const nameInput = document.getElementById('nameInput')
const roomInput = document.getElementById('roomInput')
const joinBtn = document.getElementById('joinBtn')
const leaveBtn = document.getElementById('leaveBtn')
const mainSection = document.getElementById('mainSection')
const roomLabel = document.getElementById('roomLabel')
const peersList = document.getElementById('peersList')
const messagesDiv = document.getElementById('messages')
const msgForm = document.getElementById('msgForm')
const msgInput = document.getElementById('msgInput')

let localName = null
let roomName = null

const rtcConfig = {
  iceServers: [{urls: 'stun:stun.l.google.com:19302'}],
}

const pcs = new Map()
const dataChannels = new Map()
const peerNames = new Map()

function logMessage(text, meta = '') {
  const el = document.createElement('div')
  el.className = 'message'
  el.innerHTML = `<div class="meta">${meta}</div><div>${escapeHtml(text)}</div>`
  messagesDiv.appendChild(el)
  messagesDiv.scrollTop = messagesDiv.scrollHeight
}
function escapeHtml(s) {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}
function updatePeersList() {
  peersList.innerHTML = ''
  const selfLi = document.createElement('li')
  selfLi.textContent = `${localName} (Yo)`
  peersList.appendChild(selfLi)

  for (const [id, name] of peerNames.entries()) {
    const li = document.createElement('li')
    li.textContent = `${name} (${id.slice(0, 6)})`
    peersList.appendChild(li)
  }
}

function createPeerConnection(peerId, isInitiator) {
  if (pcs.has(peerId)) return pcs.get(peerId)

  const pc = new RTCPeerConnection(rtcConfig)

  pc.onicecandidate = (evt) => {
    if (evt.candidate) {
      socket.emit('webrtc-signal', {
        to: peerId,
        from: socket.id,
        data: {type: 'ice', candidate: evt.candidate},
      })
    }
  }

  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
      pcs.delete(peerId)
      dataChannels.delete(peerId)
      peerNames.delete(peerId)
      updatePeersList()
      logMessage(`${peerId} connection state: ${pc.connectionState}`, 'system')
    }
  }

  pc.ondatachannel = (evt) => {
    const ch = evt.channel
    setupDataChannel(peerId, ch)
  }

  if (isInitiator) {
    const ch = pc.createDataChannel('chat')
    setupDataChannel(peerId, ch)
  }

  pcs.set(peerId, pc)
  return pc
}

function setupDataChannel(peerId, ch) {
  ch.onopen = () => {
    console.log('DataChannel open with', peerId)
    logMessage(
      `Canal P2P abierto con ${peerNames.get(peerId) || peerId}`,
      'system'
    )
    updatePeersList()
  }
  ch.onclose = () => {
    console.log('DataChannel closed', peerId)
    logMessage(
      `Canal P2P cerrado con ${peerNames.get(peerId) || peerId}`,
      'system'
    )
  }
  ch.onmessage = (evt) => {
    try {
      const obj = JSON.parse(evt.data)
      const fromName = obj.fromName || peerNames.get(peerId) || 'Desconocido'
      logMessage(obj.text, `${fromName} (p2p)`)
    } catch (e) {
      logMessage(evt.data, `${peerNames.get(peerId) || peerId} (p2p)`)
    }
  }
  dataChannels.set(peerId, ch)
}

async function handleSignal(from, data) {
  const pc = createPeerConnection(from, false)

  if (data.type === 'offer') {
    await pc.setRemoteDescription(new RTCSessionDescription(data.sdp))
    const answer = await pc.createAnswer()
    await pc.setLocalDescription(answer)
    socket.emit('webrtc-signal', {
      to: from,
      from: socket.id,
      data: {type: 'answer', sdp: pc.localDescription},
    })
  } else if (data.type === 'answer') {
    await pc.setRemoteDescription(new RTCSessionDescription(data.sdp))
  } else if (data.type === 'ice') {
    try {
      await pc.addIceCandidate(data.candidate)
    } catch (err) {
      console.warn('Error addIceCandidate', err)
    }
  }
}

async function createOfferTo(peerId) {
  const pc = createPeerConnection(peerId, true)
  const offer = await pc.createOffer()
  await pc.setLocalDescription(offer)
  socket.emit('webrtc-signal', {
    to: peerId,
    from: socket.id,
    data: {type: 'offer', sdp: pc.localDescription},
  })
}

socket.on('existing-peers', async (list) => {
  list.forEach((p) => {
    peerNames.set(p.id, p.name)
  })
  updatePeersList()

  for (const p of list) {
    await createOfferTo(p.id)
  }
})

socket.on('peer-joined', ({id, name}) => {
  peerNames.set(id, name)
  updatePeersList()
  logMessage(`${name} se unió a la sala`, 'system')
})

socket.on('webrtc-signal', async ({from, data}) => {
  await handleSignal(from, data)
})

socket.on('peer-left', ({id, name}) => {
  if (pcs.has(id)) {
    try {
      pcs.get(id).close()
    } catch (e) {}
    pcs.delete(id)
  }
  dataChannels.delete(id)
  peerNames.delete(id)
  updatePeersList()
  logMessage(`${name} salió de la sala`, 'system')
})

joinBtn.onclick = () => {
  const name = nameInput.value.trim()
  const room = roomInput.value.trim()
  if (!name || !room) return alert('Poné tu nombre y la sala.')
  localName = name
  roomName = room
  roomLabel.textContent = room
  document.querySelector('.join').classList.add('hidden')
  mainSection.classList.remove('hidden')

  socket.emit('join-room', {room, name})
  logMessage(`Te uniste a ${room}`, 'system')
}

leaveBtn.onclick = () => {
  if (!roomName) return

  socket.emit('leave-room', {room: roomName, name: localName})

  for (const [peerId, pc] of pcs.entries()) {
    try {
      pc.close()
    } catch {}
  }
  pcs.clear()
  dataChannels.clear()
  peerNames.clear()

  messagesDiv.innerHTML = ''
  peersList.innerHTML = ''
  logMessage(`Saliste de la sala ${roomName}`, 'system')

  roomName = null
  localName = null
  roomLabel.textContent = ''

  document.querySelector('.join').classList.remove('hidden')
  mainSection.classList.add('hidden')
}

msgForm.addEventListener('submit', (e) => {
  e.preventDefault()
  const text = msgInput.value.trim()
  if (!text) return
  logMessage(text, `${localName} (yo)`)

  for (const [peerId, ch] of dataChannels.entries()) {
    if (ch && ch.readyState === 'open') {
      ch.send(JSON.stringify({fromName: localName, fromId: socket.id, text}))
    }
  }

  msgInput.value = ''
})
