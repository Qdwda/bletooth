const ble = require('../../utils/ble')

Page({
  data: {
    status: '未连接',

    scanning: false,
    connected: false,

    esp32Devices: [],

    deviceId: '',
    serviceId: '',
    writeCharacteristicId: '',
    notifyCharacteristicId: '',

    services: [],
    characteristics: [],

    commandHex: '01 03 00 03 00 01',
    sendHex: '',
    receivedHex: '',

    sendTime: 0,
    delayMs: ''
  },

  scanTimer: null,

  onLoad() {
    ble.onReceive(data => {
      const now = Date.now()
      let delayMs = ''

      if (this.data.sendTime) {
        delayMs = now - this.data.sendTime
      }

      this.setData({
        receivedHex: data.hex,
        delayMs
      })

      console.log('页面收到蓝牙数据：', data.hex)
      console.log('本次往返延迟：', delayMs, 'ms')
    })
  },

  clearScanTimer() {
    if (this.scanTimer) {
      clearTimeout(this.scanTimer)
      this.scanTimer = null
    }
  },

  onCommandInput(e) {
    this.setData({
      commandHex: e.detail.value
    })
  },

  async onStartScan() {
    if (this.data.connected) {
      wx.showToast({
        title: '请先断开当前设备',
        icon: 'none'
      })
      return
    }

    // 防止重复点击扫描导致多个定时器同时存在
    this.clearScanTimer()

    this.setData({
      status: '正在扫描 ESP32 设备，最多扫描 10 秒...',
      scanning: true,
      esp32Devices: [],

      deviceId: '',
      serviceId: '',
      writeCharacteristicId: '',
      notifyCharacteristicId: '',

      services: [],
      characteristics: [],

      sendHex: '',
      receivedHex: '',
      delayMs: ''
    })

    try {
      await ble.startScanEsp32Devices({
        onFound: devices => {
          this.setData({
            esp32Devices: devices,
            status: `扫描中，已发现 ${devices.length} 台 ESP32 设备`
          })
        }
      })

      // 核心：10 秒后自动停止扫描
      this.scanTimer = setTimeout(async () => {
        await ble.stopScan()

        const count = this.data.esp32Devices.length

        this.setData({
          scanning: false,
          status: count > 0
            ? `扫描完成，发现 ${count} 台 ESP32 设备，请点击设备连接`
            : '扫描超时，未发现 ESP32 设备，请重新点击扫描'
        })

        this.scanTimer = null
      }, 10000)

      wx.showToast({
        title: '开始扫描',
        icon: 'none'
      })
    } catch (err) {
      console.error('扫描失败：', err)

      this.clearScanTimer()

      this.setData({
        status: '扫描失败',
        scanning: false
      })

      wx.showModal({
        title: '扫描失败',
        content: err.message || JSON.stringify(err),
        showCancel: false
      })
    }
  },

  async onStopScan() {
    this.clearScanTimer()

    await ble.stopScan()

    this.setData({
      status: '已停止扫描',
      scanning: false
    })

    wx.showToast({
      title: '已停止扫描',
      icon: 'none'
    })
  },

  async onSelectDevice(e) {
    const deviceId = e.currentTarget.dataset.deviceId

    const device = this.data.esp32Devices.find(item => {
      return item.deviceId === deviceId
    })

    if (!deviceId) {
      wx.showToast({
        title: '设备 ID 为空',
        icon: 'none'
      })
      return
    }

    // 点击设备连接时，立刻清除扫描定时器，并停止扫描
    this.clearScanTimer()
    await ble.stopScan()

    this.setData({
      status: `正在连接 ${device ? device.name : 'ESP32 设备'}...`,
      scanning: false,
      connected: false,

      deviceId: '',
      serviceId: '',
      writeCharacteristicId: '',
      notifyCharacteristicId: '',

      services: [],
      characteristics: [],

      sendHex: '',
      receivedHex: '',
      delayMs: ''
    })

    try {
      const result = await ble.connectDevice(deviceId)

      this.setData({
        status: `${device ? device.name : 'ESP32 设备'} 已连接`,
        connected: true,

        deviceId: result.deviceId,
        serviceId: result.serviceId,
        writeCharacteristicId: result.writeCharacteristicId,
        notifyCharacteristicId: result.notifyCharacteristicId,

        services: result.services,
        characteristics: result.characteristics
      })

      wx.showToast({
        title: '连接成功',
        icon: 'success'
      })
    } catch (err) {
      console.error('连接失败：', err)

      this.setData({
        status: '连接失败',
        connected: false
      })

      wx.showModal({
        title: '连接失败',
        content: err.message || JSON.stringify(err),
        showCancel: false
      })
    }
  },

  async onSendHex() {
    try {
      const hex = this.data.commandHex
      const sendTime = Date.now()

      this.setData({
        sendTime,
        delayMs: '',
        receivedHex: ''
      })

      await ble.writeHex(hex)

      this.setData({
        sendHex: hex
      })

      wx.showToast({
        title: '发送成功',
        icon: 'success'
      })
    } catch (err) {
      console.error('发送 HEX 失败：', err)

      wx.showModal({
        title: '发送失败',
        content: err.message || JSON.stringify(err),
        showCancel: false
      })
    }
  },

  async onSendModbus() {
    try {
      const fullHex = ble.appendModbusCRC(this.data.commandHex)
      const sendTime = Date.now()

      this.setData({
        sendTime,
        delayMs: '',
        receivedHex: ''
      })

      await ble.writeHex(fullHex)

      this.setData({
        sendHex: fullHex
      })

      wx.showToast({
        title: '已发送 Modbus',
        icon: 'success'
      })
    } catch (err) {
      console.error('发送 Modbus 失败：', err)

      wx.showModal({
        title: '发送失败',
        content: err.message || JSON.stringify(err),
        showCancel: false
      })
    }
  },

  async onDisconnect() {
    this.clearScanTimer()

    await ble.closeConnection(this.data.deviceId)

    this.setData({
      status: '已断开连接',
      connected: false,
      scanning: false,

      deviceId: '',
      serviceId: '',
      writeCharacteristicId: '',
      notifyCharacteristicId: '',

      services: [],
      characteristics: [],

      receivedHex: '',
      delayMs: ''
    })

    wx.showToast({
      title: '已断开',
      icon: 'none'
    })
  },

  onUnload() {
    this.clearScanTimer()
    ble.stopScan()
  }
})