module.exports = {
  ...require('./blackmagic-atem'),
  ...require('./ndi-virtual-mixer'),
  ...require('./panasonic-camera'),
  ...require('./shure-mxcw'),
  ...require('./automation-tcp-server')
};
