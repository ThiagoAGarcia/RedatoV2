const express = require('express')
const http = require('http')
const {Server} = require('socket.io')
const os = require('os')

const app = express()
const server = http.createServer(app)
const io = new Server(server)

app.use(express.static('public'))

const port = 3000

function getLocalIP() {
  const nets = os.networkInterfaces()
  const candidates = ['wi-fi', 'wifi', 'wlan', 'wireless']

  for (const name of Object.keys(nets)) {
    const lname = name.toLowerCase()
    if (candidates.some((c) => lname.includes(c))) {
      for (const net of nets[name]) {
        if (net.family === 'IPv4' && !net.internal) {
          return net.address
        }
      }
    }
  }

  for (const name of Object.keys(nets)) {
    const lname = name.toLowerCase()
    if (
      lname.includes('radmin') ||
      lname.includes('hyper-v') ||
      lname.includes('wsl')
    )
      continue
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address
      }
    }
  }

  return '127.0.0.1'
}

const localIP = getLocalIP()

const clients = new Map()

io.on('connection', (socket) => {
  console.log('Nuevo cliente conectado:', socket.id)

  socket.on('join-room', ({room, name}) => {
    console.log(`${name} (${socket.id}) entra en sala: ${room}`)

    clients.set(socket.id, {name, room})
    socket.join(room)

    const existing = []
    for (const [id, info] of clients.entries()) {
      if (id !== socket.id && info.room === room) {
        existing.push({id, name: info.name})
      }
    }
    socket.emit('existing-peers', existing)

    socket.to(room).emit('peer-joined', {id: socket.id, name})
  })

  socket.on('webrtc-signal', ({to, from, data}) => {
    io.to(to).emit('webrtc-signal', {from, data})
  })

  socket.on('leave-room', ({room, name}) => {
    const info = clients.get(socket.id)
    if (info && info.room === room) {
      socket.leave(room)
      clients.delete(socket.id)
      socket.to(room).emit('peer-left', {id: socket.id, name})
      console.log(`🚪 ${name} salió de la sala ${room}`)
    }
  })

  socket.on('disconnect', () => {
    const info = clients.get(socket.id)
    if (info) {
      console.log(`${info.name} (${socket.id}) se desconectó de ${info.room}`)
      socket.to(info.room).emit('peer-left', {id: socket.id, name: info.name})
      clients.delete(socket.id)
    }
  })
})

server.listen(port, '0.0.0.0', () => {
  console.log('Servidor corriendo:')
  console.log(` → Red LAN: http://${localIP}:${port}`)
})
