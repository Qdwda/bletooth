// utils/ble.js

const TARGET_DEVICE_PREFIX = 'ESP32'

const TARGET_SERVICE_UUID = '6E400001-B5A3-F393-E0A9-E50E24DCCA9E'
const TARGET_WRITE_UUID = '6E400002-B5A3-F393-E0A9-E50E24DCCA9E'
const TARGET_NOTIFY_UUID = '6E400003-B5A3-F393-E0A9-E50E24DCCA9E'

let isBluetoothReady = false
let isDiscovering = false

let deviceFoundListener = null
let receiveListener = null

let esp32Devices = []

let currentDeviceId = ''
let currentServiceId = ''
let writeCharacteristicId = ''
let notifyCharacteristicId = ''

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function normalizeUUID(uuid = '') {
  return uuid.toUpperCase()
}

function cleanHexString(hex) {
  return String(hex || '')
    .replace(/\s+/g, '')
    .replace(/,/g, '')
    .replace(/0x/gi, '')
    .toUpperCase()
}

function arrayBufferToHex(buffer) {
  if (!buffer) return ''

  return Array.prototype.map.call(
    new Uint8Array(buffer),
    item => ('00' + item.toString(16)).slice(-2)
  ).join(' ').toUpperCase()
}

function hexToArrayBuffer(hex) {
  const cleanHex = cleanHexString(hex)

  if (!cleanHex) {
    throw new Error('请输入 HEX 数据')
  }

  if (cleanHex.length % 2 !== 0) {
    throw new Error('HEX 长度必须是偶数，例如：01 03 00 03 00 01')
  }

  if (!/^[0-9A-F]+$/.test(cleanHex)) {
    throw new Error('HEX 只能包含 0-9 和 A-F')
  }

  const buffer = new ArrayBuffer(cleanHex.length / 2)
  const dataView = new DataView(buffer)

  for (let i = 0; i < cleanHex.length / 2; i++) {
    dataView.setUint8(i, parseInt(cleanHex.substr(i * 2, 2), 16))
  }

  return buffer
}

function calcModbusCRC16(hex) {
  const cleanHex = cleanHexString(hex)

  if (!cleanHex) {
    throw new Error('请输入 HEX 数据')
  }

  if (cleanHex.length % 2 !== 0) {
    throw new Error('HEX 长度必须是偶数')
  }

  if (!/^[0-9A-F]+$/.test(cleanHex)) {
    throw new Error('HEX 只能包含 0-9 和 A-F')
  }

  let crc = 0xffff

  for (let i = 0; i < cleanHex.length; i += 2) {
    crc ^= parseInt(cleanHex.substr(i, 2), 16)

    for (let j = 0; j < 8; j++) {
      if (crc & 0x0001) {
        crc = (crc >> 1) ^ 0xa001
      } else {
        crc = crc >> 1
      }
    }
  }

  const low = crc & 0xff
  const high = (crc >> 8) & 0xff

  return (
    ('00' + low.toString(16)).slice(-2) +
    ' ' +
    ('00' + high.toString(16)).slice(-2)
  ).toUpperCase()
}

function appendModbusCRC(hex) {
  const cleanHex = cleanHexString(hex)
  const crc = calcModbusCRC16(cleanHex)
  const body = cleanHex.match(/.{2}/g).join(' ')

  return `${body} ${crc}`.toUpperCase()
}

function initBluetooth() {
  return new Promise((resolve, reject) => {
    wx.openBluetoothAdapter({
      mode: 'central',

      success(res) {
        console.log('蓝牙初始化成功：', res)
        isBluetoothReady = true
        resolve(res)
      },

      fail(err) {
        console.error('蓝牙初始化失败：', err)
        isBluetoothReady = false
        reject(err)
      }
    })
  })
}

function stopScan() {
  return new Promise(resolve => {
    wx.stopBluetoothDevicesDiscovery({
      success(res) {
        console.log('停止扫描成功：', res)
        isDiscovering = false
        resolve(res)
      },

      fail(err) {
        console.warn('停止扫描失败或当前没有在扫描：', err)
        isDiscovering = false
        resolve(err)
      }
    })
  })
}

function isEsp32Device(device) {
  const name = device.name || device.localName || ''

  // ESP32、ESP32_BLE、ESP32-001、ESP32-车间1 都可以扫出来
  return name.indexOf(TARGET_DEVICE_PREFIX) === 0
}

function formatDevice(device, source = '实时扫描') {
  return {
    name: device.name || device.localName || '未知设备',
    localName: device.localName || '',
    deviceId: device.deviceId,
    RSSI: device.RSSI,
    advertisServiceUUIDs: device.advertisServiceUUIDs || [],
    advertisHex: arrayBufferToHex(device.advertisData),
    source
  }
}

function addEsp32Device(device, source, onFound) {
  if (!device || !device.deviceId) return
  if (!isEsp32Device(device)) return

  const newDevice = formatDevice(device, source)

  const index = esp32Devices.findIndex(item => {
    return item.deviceId === newDevice.deviceId
  })

  if (index === -1) {
    esp32Devices.push(newDevice)
  } else {
    esp32Devices[index] = {
      ...esp32Devices[index],
      ...newDevice
    }
  }

  if (typeof onFound === 'function') {
    onFound(esp32Devices)
  }
}

function getCachedDevices() {
  return new Promise(resolve => {
    wx.getBluetoothDevices({
      success(res) {
        console.log('读取缓存设备：', res.devices)
        resolve(res.devices || [])
      },

      fail(err) {
        console.warn('读取缓存设备失败：', err)
        resolve([])
      }
    })
  })
}

async function startScanEsp32Devices(options = {}) {
  const { onFound } = options

  if (!isBluetoothReady) {
    await initBluetooth()
  }

  await stopScan()

  esp32Devices = []

  if (deviceFoundListener && wx.offBluetoothDeviceFound) {
    wx.offBluetoothDeviceFound(deviceFoundListener)
  }

  deviceFoundListener = res => {
    const list = res.devices || []

    list.forEach(device => {
      const name = device.name || device.localName || '未知设备'

      console.log('扫描到设备：', {
        name,
        deviceId: device.deviceId,
        RSSI: device.RSSI
      })

      addEsp32Device(device, '实时扫描', onFound)
    })
  }

  wx.onBluetoothDeviceFound(deviceFoundListener)

  return new Promise((resolve, reject) => {
    wx.startBluetoothDevicesDiscovery({
      services: [],
      allowDuplicatesKey: false,

      success(res) {
        console.log('开始扫描成功：', res)
        isDiscovering = true

        // 第二次扫描时，有些设备可能不会重新触发 onBluetoothDeviceFound
        // 所以这里主动读取缓存设备
        setTimeout(async () => {
          const cachedDevices = await getCachedDevices()

          cachedDevices.forEach(device => {
            addEsp32Device(device, '缓存列表', onFound)
          })
        }, 500)

        resolve(res)
      },

      fail(err) {
        console.error('开始扫描失败：', err)
        isDiscovering = false
        reject(err)
      }
    })
  })
}

function createConnection(deviceId) {
  return new Promise((resolve, reject) => {
    wx.createBLEConnection({
      deviceId,
      timeout: 10000,

      success(res) {
        console.log('连接成功：', res)
        currentDeviceId = deviceId
        resolve(res)
      },

      fail(err) {
        console.error('连接失败：', err)
        reject(err)
      }
    })
  })
}

function getDeviceServices(deviceId) {
  return new Promise((resolve, reject) => {
    wx.getBLEDeviceServices({
      deviceId,

      success(res) {
        console.log('获取服务成功：', res.services)
        resolve(res.services || [])
      },

      fail(err) {
        console.error('获取服务失败：', err)
        reject(err)
      }
    })
  })
}

function getDeviceCharacteristics(deviceId, serviceId) {
  return new Promise((resolve, reject) => {
    wx.getBLEDeviceCharacteristics({
      deviceId,
      serviceId,

      success(res) {
        console.log('获取特征值成功：', res.characteristics)
        resolve(res.characteristics || [])
      },

      fail(err) {
        console.error('获取特征值失败：', err)
        reject(err)
      }
    })
  })
}

function enableNotify(deviceId, serviceId, characteristicId) {
  return new Promise((resolve, reject) => {
    wx.notifyBLECharacteristicValueChange({
      deviceId,
      serviceId,
      characteristicId,
      state: true,

      success(res) {
        console.log('开启 notify 成功：', res)
        resolve(res)
      },

      fail(err) {
        console.error('开启 notify 失败：', err)
        reject(err)
      }
    })
  })
}

async function setupCharacteristics(deviceId, services) {
  const targetService = services.find(service => {
    return normalizeUUID(service.uuid) === normalizeUUID(TARGET_SERVICE_UUID)
  })

  if (!targetService) {
    throw new Error('没有找到目标服务：' + TARGET_SERVICE_UUID)
  }

  currentServiceId = targetService.uuid

  const characteristics = await getDeviceCharacteristics(deviceId, currentServiceId)

  const writeChar = characteristics.find(item => {
    return normalizeUUID(item.uuid) === normalizeUUID(TARGET_WRITE_UUID)
  }) || characteristics.find(item => {
    return item.properties.write || item.properties.writeNoResponse
  })

  const notifyChar = characteristics.find(item => {
    return normalizeUUID(item.uuid) === normalizeUUID(TARGET_NOTIFY_UUID)
  }) || characteristics.find(item => {
    return item.properties.notify || item.properties.indicate
  })

  if (!writeChar) {
    throw new Error('没有找到可写特征值')
  }

  if (!notifyChar) {
    throw new Error('没有找到 notify / indicate 特征值')
  }

  writeCharacteristicId = writeChar.uuid
  notifyCharacteristicId = notifyChar.uuid

  await enableNotify(deviceId, currentServiceId, notifyCharacteristicId)

  return {
    serviceId: currentServiceId,
    characteristics,
    writeCharacteristicId,
    notifyCharacteristicId
  }
}

async function connectDevice(deviceId) {
  if (!deviceId) {
    throw new Error('deviceId 不能为空')
  }

  await stopScan()

  await createConnection(deviceId)

  await sleep(300)

  const services = await getDeviceServices(deviceId)
  const characteristicInfo = await setupCharacteristics(deviceId, services)

  return {
    deviceId,
    services,
    ...characteristicInfo
  }
}

function onReceive(callback) {
  if (receiveListener && wx.offBLECharacteristicValueChange) {
    wx.offBLECharacteristicValueChange(receiveListener)
  }

  receiveListener = result => {
    const hex = arrayBufferToHex(result.value)

    console.log('收到蓝牙数据：', {
      deviceId: result.deviceId,
      serviceId: result.serviceId,
      characteristicId: result.characteristicId,
      hex
    })

    if (typeof callback === 'function') {
      callback({
        ...result,
        hex
      })
    }
  }

  wx.onBLECharacteristicValueChange(receiveListener)
}

function writeHex(hex) {
  return new Promise((resolve, reject) => {
    if (!currentDeviceId || !currentServiceId || !writeCharacteristicId) {
      reject(new Error('蓝牙未连接或写特征值未准备好'))
      return
    }

    let buffer

    try {
      buffer = hexToArrayBuffer(hex)
    } catch (err) {
      reject(err)
      return
    }

    wx.writeBLECharacteristicValue({
      deviceId: currentDeviceId,
      serviceId: currentServiceId,
      characteristicId: writeCharacteristicId,
      value: buffer,

      success(res) {
        console.log('发送成功：', hex)
        resolve(res)
      },

      fail(err) {
        console.error('发送失败：', err)
        reject(err)
      }
    })
  })
}

function closeConnection(deviceId) {
  return new Promise(resolve => {
    const id = deviceId || currentDeviceId

    if (!id) {
      resolve()
      return
    }

    wx.closeBLEConnection({
      deviceId: id,

      success(res) {
        console.log('断开连接成功：', res)

        currentDeviceId = ''
        currentServiceId = ''
        writeCharacteristicId = ''
        notifyCharacteristicId = ''

        resolve(res)
      },

      fail(err) {
        console.warn('断开连接失败：', err)

        currentDeviceId = ''
        currentServiceId = ''
        writeCharacteristicId = ''
        notifyCharacteristicId = ''

        resolve(err)
      }
    })
  })
}

module.exports = {
  TARGET_DEVICE_PREFIX,
  TARGET_SERVICE_UUID,
  TARGET_WRITE_UUID,
  TARGET_NOTIFY_UUID,

  initBluetooth,
  startScanEsp32Devices,
  stopScan,
  connectDevice,
  closeConnection,

  onReceive,
  writeHex,

  cleanHexString,
  hexToArrayBuffer,
  arrayBufferToHex,
  calcModbusCRC16,
  appendModbusCRC
}