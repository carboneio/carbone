var assert = require('assert');
var carbone = require('../lib/index');
var path  = require('path');
var fs = require('fs');
var os = require('os');
var helper = require('../lib/helper');
var converter = require('../lib/converter');
var file = require('../lib/file');
var params = require('../lib/params');
var exec = require('child_process').exec;
var which = require('which');
var execFile = require('child_process').execFile;
var tempPath = path.join(__dirname, 'temp');

var defaultOptions = {
  pipeNamePrefix : '_carbone',
  factories      : 1,
  startFactory   : false,
  attempts       : 2,
  tempPath       : tempPath
};

describe('Converter', function () {
  beforeEach(function () {
    helper.rmDirRecursive(tempPath);
    fs.mkdirSync(tempPath, '0755');
  });
  afterEach(function () {
    helper.rmDirRecursive(tempPath);
  });
  after(function () {
    carbone.reset();
  });


  describe('shouldTheFactoryBeRestarted', function () {
    it('should return not restart LO if factoryMemoryFileSize = 0 or factoryMemoryThreshold = 0', function () {
      var _params = {
        factoryMemoryFileSize  : 0,
        factoryMemoryThreshold : 0
      };
      helper.assert(converter.shouldTheFactoryBeRestarted(_params, 1000, 100), false);
      helper.assert(converter.shouldTheFactoryBeRestarted(_params, 1   , 1000000), false);
      _params.factoryMemoryFileSize = 10000;
      helper.assert(converter.shouldTheFactoryBeRestarted(_params, 1   , 100000000), false);
      _params.factoryMemoryFileSize = 10000;
      _params.factoryMemoryThreshold = 0;
      helper.assert(converter.shouldTheFactoryBeRestarted(_params, 1   , 100000000), false);
      helper.assert(converter.shouldTheFactoryBeRestarted(_params, 100000000, 100000000), false);
    });
    it('should restart LO if the threshold is reached', function () {
      var _params = {
        factoryMemoryFileSize  : 2,
        factoryMemoryThreshold : 20
      };
      helper.assert(converter.shouldTheFactoryBeRestarted(_params, 1000, 99), false);
      helper.assert(converter.shouldTheFactoryBeRestarted(_params, 1000, 100), true);
      helper.assert(converter.shouldTheFactoryBeRestarted(_params, 1000, 101), true);
      helper.assert(converter.shouldTheFactoryBeRestarted(_params, 10  , 101), true);
      helper.assert(converter.shouldTheFactoryBeRestarted(_params, 10  , 1  ), true);
      helper.assert(converter.shouldTheFactoryBeRestarted(_params, 10  , 0  ), false);
    });
  });

  describe('init', function () {
    afterEach(function (done) {
      converter.exit(function () {
        converter.init(defaultOptions, done);
      });
    });
    /* it.skip('should be able to convert in docx, doc... ');
    it.skip('should accept temp directory with whitespaces');*/
    it('should start one conversion factory and return a object which describes the factories (pid, ...)', function (done) {
      converter.init({factories : 1, startFactory : true, tempPath : tempPath}, function (factories) {
        var _nbFactories = 0;
        var _cachePathRegex = new RegExp(tempPath);
        _nbFactories = Object.keys(factories).length;
        helper.assert(_nbFactories, 1);
        helper.assert(factories[0].mode, 'pipe');
        helper.assert(/_carbone/g.test(factories[0].pipeName), true);
        helper.assert(_cachePathRegex.test(factories[0].userCachePath), true);
        helper.assert(/[0-9]+/g.test(factories[0].pid), true);
        helper.assert(factories[0].isReady, true);
        helper.assert(factories[0].isConverting, false);
        done();
      });
    });
    it('should start 3 conversion factory and take into account the options object.\
             the factories should have different pids, and different cache path', function (done) {
      var _customOptions = {
        pipeNamePrefix : '_carboneTest',
        factories      : 3,
        startFactory   : true,
        tempPath       : tempPath
      };
      converter.init(_customOptions, function (factories) {
        var _nbFactories = 0;
        var _cachePathRegex = new RegExp(tempPath);
        _nbFactories = Object.keys(factories).length;
        helper.assert(_nbFactories, 3);

        helper.assert(factories[0].mode, 'pipe');
        helper.assert(/_carboneTest/g.test(factories[0].pipeName), true);
        helper.assert(_cachePathRegex.test(factories[0].userCachePath), true);
        helper.assert(/[0-9]+/g.test(factories[0].pid), true);
        helper.assert(factories[0].isReady, true);

        helper.assert(factories[2].mode, 'pipe');
        helper.assert(/_carboneTest/g.test(factories[0].pipeName), true);
        helper.assert(_cachePathRegex.test(factories[2].userCachePath), true);
        helper.assert(/[0-9]+/g.test(factories[2].pid), true);
        helper.assert(factories[2].isReady, true);

        helper.assert((factories[2].pid           !== factories[0].pid), true);
        helper.assert((factories[2].userCachePath !== factories[0].userCachePath), true);

        done();
      });
    });
  });

  describe('exit', function () {
    // LibreOffice creates two sockets: the one Carbone asks for, and its own (SingleOfficeIPC)
    // Only list the sockets of the given process: other LibreOffice may be running
    function listSockets (pid) {
      var _inodes = fs.readdirSync(`/proc/${pid}/fd`).map(function (fd) {
        try {
          return (/^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${pid}/fd/${fd}`)) || [])[1];
        }
        catch (errorToIgnore) {
          return undefined; // closed in the meantime
        }
      });
      var _sockets = fs.readFileSync('/proc/net/unix', 'utf8').split('\n').map(line => line.trim().split(/\s+/))
        .filter(columns => columns.length > 7 && columns[7].includes('/OSL_PIPE_') && _inodes.includes(columns[6]))
        .map(columns => columns[7]);
      return [...new Set(_sockets)];
    }
    function startAndListSockets (callback) {
      converter.init({factories : 1, startFactory : true, tempPath : tempPath}, function (factories) {
        var _sockets = listSockets(factories[0].pid);
        assert.equal(_sockets.length, 2);
        callback(factories[0], _sockets);
      });
    }
    function assertRemoved (sockets) {
      assert.deepEqual(sockets.filter(name => fs.existsSync(name)), []);
    }

    before(function (done) {
      if (process.platform !== 'linux') {
        return this.skip();
      }
      converter.exit(done);
    });
    afterEach(function (done) {
      converter.exit(function () {
        converter.init(defaultOptions, done);
      });
    });

    it('should not leave LibreOffice sockets or user profile', function (done) {
      startAndListSockets(function (factory, sockets) {
        converter.exit(function () {
          assertRemoved(sockets);
          assert.equal(fs.existsSync(factory.userCachePath), false);
          done();
        });
      });
    });
    it('should not leave LibreOffice sockets if Python is already dead', function (done) {
      startAndListSockets(function (factory, sockets) {
        factory.pythonThread.kill('SIGKILL');
        converter.exit(function () {
          assertRemoved(sockets);
          done();
        });
      });
    });
    it('should kill LibreOffice if it does not react to SIGTERM', function (done) {
      startAndListSockets(function (factory, sockets) {
        var _officeThread = factory.officeThread;
        _officeThread.kill('SIGSTOP');
        converter.exit(function () {
          assert.equal(_officeThread.signalCode, 'SIGKILL');
          // LibreOffice could not remove its own socket
          sockets.filter(name => name.includes('SingleOfficeIPC')).forEach(name => fs.unlinkSync(name));
          assertRemoved(sockets);
          done();
        });
      });
    });
    it('should not leave LibreOffice, sockets or user profile when process.exit is called', function (done) {
      var _script = `
        const fs = require('fs');
        ${listSockets.toString()}
        const converter = require(${JSON.stringify(path.resolve(__dirname, '../lib/converter'))});
        converter.init({ factories : 1, startFactory : true, tempPath : ${JSON.stringify(tempPath)} }, function (factories) {
          fs.writeSync(1, JSON.stringify({ sockets : listSockets(factories[0].pid), pid : factories[0].pid, userCachePath : factories[0].userCachePath }));
          process.exit();
        });`;
      execFile(process.execPath, ['-e', _script], function (err, stdout) {
        assert.equal(err, null);
        var _result = JSON.parse(stdout);
        assert.equal(_result.sockets.length, 2);
        assertRemoved(_result.sockets);
        assert.equal(fs.existsSync(_result.userCachePath), false);
        assert.throws(() => process.kill(_result.pid, 0), { code : 'ESRCH' });
        done();
      });
    });
  });

  describe('convertFile', function () {
    afterEach(function (done) {
      converter.exit(function () {
        setTimeout(function () {
          converter.init(defaultOptions, done);
        }, 1000);
      });
    });
    it('should render a pdf and start an conversion factory automatically if no factories exist', function (done) {
      var _pdfExpectedPath = path.resolve('./test/datasets/test_odt_render_static.pdf');
      var _filePath = path.resolve('./test/datasets/test_odt_render_static.odt');
      var _outputPath = path.join(tempPath, 'output1.pdf');
      converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
        var _result   = fs.readFileSync(resultPath);
        var _expected = fs.readFileSync(_pdfExpectedPath);
        helper.assert(resultPath, _outputPath);
        assert.equal(_result.slice(0, 4).toString(), '%PDF');
        assert.equal(_result.slice(8, 70).toString(), _expected.slice(8, 70).toString());
        done();
      });
    });
    it('should render JPG images', function (done) {
      const _magicNumberJPG = 'ffd8ff';
      var _filePath = path.resolve('./test/datasets/test_odt_render_static.odt');
      var _outputPath = path.join(tempPath, 'output181.jpg');
      converter.convertFile(_filePath, 'writer_jpg_Export', '', _outputPath, function (err, bufferSmallImagePath) {
        var _bufferSmallImage = fs.readFileSync(bufferSmallImagePath);
        assert.strictEqual(err, null);
        helper.assert(_bufferSmallImage.slice(0, 3).toString('hex'), _magicNumberJPG);
        var _outputPathBig = path.join(tempPath, 'output186.jpg');
        done();
      });
    });

    it('should render JPG images', function (done) {
      const _magicNumberJPG = 'ffd8ff';
      var _filePath = path.resolve('./test/datasets/test_odt_render_static.odt');
      var _outputPathLow = path.join(tempPath, 'output206.jpg');
      converter.convertFile(_filePath, 'writer_jpg_Export', '', _outputPathLow, function (err, bufferLowQualityPath) {
        assert.strictEqual(err, null);
        var _bufferLowQuality = fs.readFileSync(bufferLowQualityPath);
        helper.assert(_bufferLowQuality.slice(0, 3).toString('hex'), _magicNumberJPG);
        var _outputPathMax = path.join(tempPath, 'output212.jpg');
        done();
      });
    });

    it('should render a PNG image', function (done) {
      var _magicNumberPNG = '89504e470d0a1a0a';
      var _filePath = path.resolve('./test/datasets/test_odt_render_static.odt');
      var _outputNotCompressed = path.join(tempPath, 'output229.png');
      converter.convertFile(_filePath, 'writer_png_Export', '', _outputNotCompressed, function (err, bufferNotCompressed) {
        assert.strictEqual(err, null);
        var _bufferNotCompressed = fs.readFileSync(bufferNotCompressed);
        helper.assert(_bufferNotCompressed.slice(0, 8).toString('hex'), _magicNumberPNG);
        var _outputCompressed = path.join(tempPath, 'output235.png');
        done();
      });
    });

    it('should restart automatically the conversion factory if it crashes', function (done) {
      var _filePath = path.resolve('./test/datasets/test_odt_render_static.odt');
      var _outputPath = path.join(tempPath, 'output2.pdf');
      converter.init({factories : 1, startFactory : true, tempPath : tempPath}, function (factories) {
        converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
          helper.assert(err+'', 'null');
          var _result = fs.readFileSync(resultPath);
          assert.equal(_result.slice(0, 4).toString(), '%PDF');
          // kill LibreOffice thread
          process.kill(factories['0'].pid);
          // try another conversion
          // with Node v4, process.kill seems to be very slow. So I add a "setTimeout" but I'm not very happy with it
          setTimeout(function () {
            _outputPath = path.join(tempPath, 'output3.pdf');
            converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
              helper.assert(err+'', 'null');
              _result = fs.readFileSync(resultPath);
              assert.equal(_result.slice(0, 4).toString(), '%PDF');
              done();
            });
          }, 200);
        });
      });
    });
    it('should be fast to render a pdf with four Factories', function (done) {
      converter.init({factories : 4, startFactory : true, tempPath : tempPath}, function () {
        var _filePath = path.resolve('./test/datasets/test_odt_render_static.odt');
        var _nbExecuted = 200;
        var _results = [];
        var _waitedResponse = _nbExecuted;
        var _start = new Date();
        for (var i = 0; i < _nbExecuted; i++) {
          var _outputPath = path.join(tempPath, 'output__'+i+'.pdf');
          converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
            _waitedResponse--;
            if (!err) {
              _results.push(resultPath);
            }
            if (_waitedResponse === 0) {
              theEnd();
            }
          });
        }
        function theEnd () {
          var _end = new Date();
          var _elapsed = (_end.getTime() - _start.getTime())/_nbExecuted; // time in milliseconds
          console.log('\n\n Conversion to PDF Time Elapsed : '+_elapsed + ' ms per pdf for '+_nbExecuted+' conversions (usally around 65ms) \n\n\n');
          for (var i = 0; i < _results.length; i++) {
            var _result = fs.readFileSync(_results[i]);
            assert.equal(_result.slice(0, 4).toString(), '%PDF');
          }
          assert.equal((_elapsed < (350 * helper.CPU_PERFORMANCE_FACTOR)), true);
          done();
        }
      });
    });
    it('should be extremely robust. It should not loose any jobs even if the office or python thread crash randomly', function (done) {
      converter.init({factories : 4, startFactory : true, tempPath : tempPath, attempts : 10}, function (factories) {
        var _filePath = path.resolve('./test/datasets/test_odt_render_static.odt');
        var _nbExecuted = 100;
        var _crashModulo = 28;
        var _results = [];
        var _waitedResponse = _nbExecuted;
        var _start = new Date();
        for (var i = 0; i < _nbExecuted; i++) {
          var _outputPath = path.join(tempPath, 'output__'+i+'.pdf');
          converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
            if (_waitedResponse % _crashModulo === 0) {
              var _factoryId = Math.floor((Math.random()*4)); // (0 -> 3)
              var _threadChoice = Math.random(); // (0.0 -> 1.0)
              var _factory = factories[_factoryId];
              if (_factory) {
                if (_threadChoice > 0.5 && _factory.officeThread) {
                  _factory.officeThread.kill();
                }
                else if (_factory.pythonThread) {
                  _factory.pythonThread.kill();
                }
              }
            }
            _waitedResponse--;
            if (!err) {
              _results.push(resultPath);
            }
            if (_waitedResponse === 0) {
              theEnd();
            }
          });
        }
        function theEnd () {
          var _end = new Date();
          var _elapsed = (_end.getTime() - _start.getTime())/_nbExecuted; // time in milliseconds
          console.log('\n\n Conversion to PDF Time Elapsed : '+_elapsed + ' ms per pdf for '+_nbExecuted+' conversions with '+(_nbExecuted/_crashModulo).toFixed(0)+' crashes\n\n\n');
          for (var i = 0; i < _results.length; i++) {
            var _result = fs.readFileSync(_results[i]);
            assert.equal(_result.slice(0, 4).toString(), '%PDF');
          }
          assert.equal((_elapsed < 400), true);
          done();
        }
      });
    });
    it('should not restart the conversion factory if the document is corrupted. It should return an error message', function (done) {
      var _filePath = path.resolve('./test/datasets/test_odt_render_corrupted.odt');
      converter.init({factories : 1, startFactory : true, tempPath : tempPath}, function (factories) {
        var _officePID = factories['0'].pid;
        var _outputPath = path.join(tempPath, 'output241.pdf');
        converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err) {
          assert.equal(err+'', 'Error: Could not open document');
          assert.equal(factories['0'].pid, _officePID);
          done();
        });
      });
    });
    it('should not restart the conversion factory if the document can be opened, but cannot be converted', function (done) {
      var _filePath = path.resolve('./test/datasets/test_spreadsheet.ods');
      converter.init({factories : 1, startFactory : true, tempPath : tempPath}, function (factories) {
        var _officePID = factories['0'].pid;
        var _outputPath = path.join(tempPath, 'output241.pdf');
        converter.convertFile(_filePath, 'MS Word 97', '', _outputPath, function (err) {
          assert.equal(err+'', 'Error: Could not convert document');
          assert.equal(factories['0'].pid, _officePID);
          done();
        });
      });
    });
    it('should still restart the conversion factory if the document could not be opened more than 10 times', function (done) {
      var _filePath = path.resolve('./test/datasets/test_odt_render_corrupted.odt');
      var _nbAttemptMax = 10;
      var _nbAttempt = _nbAttemptMax;
      converter.init({factories : 1, startFactory : true, tempPath : tempPath, attempts : 1}, function (factories) {
        var _officePID = factories['0'].pid;
        for (var i = 0; i < _nbAttemptMax; i++) {
          var _outputPath = path.join(tempPath, 'output__'+i+'.pdf');
          converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err) {
            _nbAttempt--;
            assert.equal(/Could/.test(err), true);
            assert.equal(factories['0'].pid, _officePID);
            // the 10th conversion will restart LibreOffice
            if (_nbAttempt === 0) {
              _outputPath = path.join(tempPath, 'output265.pdf');
              converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err) {
                assert.equal(/Could/.test(err), true);
                assert.notEqual(factories['0'].pid, _officePID);
                _filePath = path.resolve('./test/datasets/test_odt_render_static.odt');
                _outputPath = path.join(tempPath, 'output284.pdf');
                converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
                  assert.equal(err, null);
                  var _result = fs.readFileSync(resultPath);
                  assert.equal(_result.slice(0, 4).toString(), '%PDF');
                  done();
                });
              });
            }
          });
        }
      });
    });
    it('should not restart the conversion factory if there is at least one success between 10 fails\
      it should not crash if formatOption is undefined', function (done) {
      var _filePath = '';
      var _filePathKO = path.resolve('./test/datasets/test_odt_render_corrupted.odt');
      var _filePathOK = path.resolve('./test/datasets/test_odt_render_static.odt');
      var _nbAttemptMax = 15;
      var _nbAttempt = _nbAttemptMax;
      converter.init({factories : 1, startFactory : true, tempPath : tempPath, attempts : 1}, function (factories) {
        var _officePID = factories['0'].pid;
        for (var i = 0; i < _nbAttemptMax; i++) {
          if (i===7) {
            _filePath = _filePathOK;
          }
          else {
            _filePath = _filePathKO;
          }
          var _outputPath = path.join(tempPath, 'output__'+i+'.pdf');
          converter.convertFile(_filePath, 'writer_pdf_Export', undefined, _outputPath, function () {
            _nbAttempt--;
            assert.equal(factories['0'].pid, _officePID);
            if (_nbAttempt === 0) {
              done();
            }
          });
        }
      });
    });
  });

  describe('security', function () {
    var SECRET_TEXT  = 'CARBONE_SECRET_LEAK_7192';
    var CONTROL_TEXT = 'CONTROLVISIBLE';

    /*
     * This test is skipped instead of failing when LibreOffice is missing, so a contributor
     * without it still gets a meaningful run.
     */
    function isLibreOfficeInstalled () {
      if (which.sync('soffice', { nothrow : true }) !== null || which.sync('soffice.bin', { nothrow : true }) !== null) {
        return true;
      }
      return fs.existsSync('/Applications/LibreOffice.app/Contents/MacOS/soffice');
    }

    after(function (done) {
      converter.exit(done);
    });

    it('should not leak a local file through an ODT linked section (text:section-source)', function (done) {
      if (isLibreOfficeInstalled() === false) {
        return this.skip();
      }
      var _secretFile = path.join(tempPath, 'secret.txt');
      fs.writeFileSync(_secretFile, SECRET_TEXT);
      var _content = '<?xml version="1.0" encoding="UTF-8"?>'
        + '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"'
        + ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"'
        + ' xmlns:xlink="http://www.w3.org/1999/xlink"'
        + ' office:version="1.2"><office:body><office:text>'
        + '<text:p>' + CONTROL_TEXT + '</text:p>'
        + '<text:section text:name="LeakSection">'
        + '<text:section-source xlink:href="file://' + _secretFile + '" xlink:show="embed" xlink:actuate="onLoad"/>'
        + '</text:section>'
        + '</office:text></office:body></office:document-content>';
      var _manifest = '<?xml version="1.0" encoding="UTF-8"?>'
        + '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2">'
        + '<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/>'
        + '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>'
        + '<manifest:file-entry manifest:full-path="styles.xml" manifest:media-type="text/xml"/>'
        + '</manifest:manifest>';
      var _styles = '<?xml version="1.0" encoding="UTF-8"?>'
        + '<office:document-styles xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" office:version="1.2"><office:styles/></office:document-styles>';
      file.zip([
        { name : 'mimetype',              data : Buffer.from('application/vnd.oasis.opendocument.text') },
        { name : 'META-INF/manifest.xml', data : Buffer.from(_manifest) },
        { name : 'content.xml',           data : Buffer.from(_content) },
        { name : 'styles.xml',            data : Buffer.from(_styles) }
      ], function (err, buffer) {
        assert.equal(err, null);
        var _templatePath = path.join(tempPath, 'leak-section-file.odt');
        var _outputPath   = path.join(tempPath, 'leak-section-file.txt');
        fs.writeFileSync(_templatePath, buffer);
        converter.convertFile(_templatePath, 'Text', '', _outputPath, function (err, resultPath) {
          assert.equal(err, null);
          var _text = fs.readFileSync(resultPath, 'utf8');
          helper.assert(_text.indexOf(CONTROL_TEXT) !== -1, true, 'control text missing: the document was not converted');
          helper.assert(_text.indexOf(SECRET_TEXT) !== -1, false, 'the content of a local file leaked into the converted document');
          done();
        });
      });
    });
  });

  describe('LO Memory monitoring and report timeout', function () {
    const totatMemoryAvailableMB     = os.totalmem() / 1024 / 1024;
    const factoryMemoryThreshold     = 8; // 8 %
    const nbConversionBoundary       = 5; // below it os ok, above it restarts LO
    const nbConversionForRestart     = nbConversionBoundary + 1;
    const nbConversionWithoutRestart = nbConversionBoundary - 1;
    // adapt factoryMemoryFileSize according to the system memory to make the test machine-independant
    const factoryMemoryFileSize      = totatMemoryAvailableMB * factoryMemoryThreshold / (nbConversionBoundary * 100);
    const memoryOptions = {
      factories              : 1,
      startFactory           : true,
      tempPath               : tempPath,
      factoryMemoryFileSize  : factoryMemoryFileSize,
      factoryMemoryThreshold : factoryMemoryThreshold
    };

    afterEach(function (done) {
      converter.exit(done);
      carbone.reset();
    });

    it('should not reach the memory threshold and the factory process shouldn\'t be killed', function (done) {
      var _filePath = path.resolve('./test/datasets/test_odt_render_static.odt');
      converter.init(memoryOptions, function (factories) {
        const _officePID = factories['0'].pid;
        for (let i = 0; i <= nbConversionWithoutRestart; i++) {
          var _outputPath = path.join(tempPath, 'output_'+i+'.pdf');
          converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
            helper.assert(err+'', 'null');
            var _result = fs.readFileSync(resultPath);
            assert.equal(_result.slice(0, 4).toString(), '%PDF');
            assert.equal(factories['0'].pid, _officePID);
            if (i === nbConversionWithoutRestart) {
              done();
            }
          });
        }
      });
    });

    it('should reach the memory threshold  and the factory process should be killed', function (done) {
      var _filePath = path.resolve('./test/datasets/test_odt_render_static.odt');
      converter.init(memoryOptions, function (factories) {
        const _officePID = factories['0'].pid;
        for (let i = 0; i <= nbConversionForRestart; i++) {
          var _outputPath = path.join(tempPath, 'output_'+i+'.pdf');
          converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
            helper.assert(err+'', 'null');
            var _result = fs.readFileSync(resultPath);
            assert.equal(_result.slice(0, 4).toString(), '%PDF');
            if (i === nbConversionForRestart) {
              assert.notEqual(factories['0'].pid, _officePID);
              done();
            }
          });
        }
      });
    });

    it('should reach the memory threshold and 4 factories should be killed', function (done) {
      var _filePath = path.resolve('./test/datasets/test_odt_render_static.odt');
      memoryOptions.factories = 4;
      converter.init(memoryOptions, function (factories) {
        const _officePIDs = [factories['0'].pid, factories['1'].pid, factories['2'].pid, factories['3'].pid];
        const _maxLoops = nbConversionForRestart * memoryOptions.factories;
        for (let i = 0; i <= _maxLoops; i++) {
          var _outputPath = path.join(tempPath, 'output_'+i+'.pdf');
          converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
            helper.assert(err+'', 'null');
            var _result = fs.readFileSync(resultPath);
            assert.equal(_result.slice(0, 4).toString(), '%PDF');
            if (i === _maxLoops) {
              for (let i = 0; i < _officePIDs.length; i++) {
                assert.notEqual(factories[i+''].pid, _officePIDs[i]);
              }
              done();
            }
          });
        }
      });
    });

    it('should not timeout and should not kill the factory process. (timeout disabled)', function (done) {
      var _filePath = path.resolve('./test/datasets/test_odt_render_static.odt');
      memoryOptions.converterFactoryTimeout = 0;
      converter.init(memoryOptions, function (factories) {
        const _officePID = factories['0'].pid;
        var _outputPath = path.join(tempPath, 'output_413.pdf');
        converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
          helper.assert(err+'', 'null');
          var _result = fs.readFileSync(resultPath);
          assert.equal(_result.slice(0, 4).toString(), '%PDF');
          assert.equal(factories['0'].pid, _officePID);
          done();
        });
      });
    });

    it('should timeout if the report is too long to convert, return an error and should be able to convert again after', function (done) {
      var _filePath = path.resolve('./test/datasets/test_odt_render_static.odt');
      memoryOptions.converterFactoryTimeout = 5;
      converter.init(memoryOptions, function (factories) {
        const _officePID = factories['0'].pid;
        var _outputPath = path.join(tempPath, 'output_429.pdf');
        converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
          helper.assert(err instanceof Error, true);
          helper.assert(err+'', 'Error: Document conversion timeout reached ('+params.converterFactoryTimeout+' ms)');
          helper.assert(resultPath, _outputPath);
          params.converterFactoryTimeout = 10000;
          _outputPath = path.join(tempPath, 'output_435.pdf');
          converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
            const _newOfficePIDAfter = factories['0'].pid;
            helper.assert(_officePID !== _newOfficePIDAfter, true);
            helper.assert(err+'', 'null');
            var _result = fs.readFileSync(resultPath);
            assert.equal(_result.slice(0, 4).toString(), '%PDF');
            done();
          });
        });
      });
    });

    it('should convert one file, another with timeout, and another without timeout', function (done) {
      var _filePath = path.resolve('./test/datasets/test_odt_render_static.odt');
      memoryOptions.converterFactoryTimeout = 5;
      converter.init(memoryOptions, function (factories) {
        const _officePID = factories['0'].pid;
        params.converterFactoryTimeout = 10000;
        var _outputPath = path.join(tempPath, 'output_454.pdf');
        converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
          const _newOfficePID = factories['0'].pid;
          helper.assert(_officePID, _newOfficePID);
          helper.assert(err+'', 'null');
          var _result = fs.readFileSync(resultPath);
          assert.equal(_result.slice(0, 4).toString(), '%PDF');
          params.converterFactoryTimeout = 2;
          _outputPath = path.join(tempPath, 'output_4262.pdf');
          converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
            helper.assert(err instanceof Error, true);
            helper.assert(err+'', 'Error: Document conversion timeout reached ('+params.converterFactoryTimeout+' ms)');
            helper.assert(resultPath, _outputPath);
            params.converterFactoryTimeout = 10000;
            _outputPath = path.join(tempPath, 'output_468.pdf');
            converter.convertFile(_filePath, 'writer_pdf_Export', '', _outputPath, function (err, resultPath) {
              const _newOfficePIDAfter = factories['0'].pid;
              helper.assert(_officePID !== _newOfficePIDAfter, true);
              helper.assert(err+'', 'null');
              _result = fs.readFileSync(resultPath);
              assert.equal(_result.slice(0, 4).toString(), '%PDF');
              done();
            });
          });
        });
      });
    });
  });

  describe('exit', function () {
    before(function () {
      var _tempContent = helper.walkDirSync(tempPath);
      if (_tempContent.length > 0) {
        console.error(`Warning - ${_tempContent.length} files hasn't been deleted at the end of the previous tests.`);
        helper.rmDirRecursive(tempPath);
      }
    });

    afterEach(function (done) {
      converter.exit(function () {
        converter.init(defaultOptions, done);
      });
    });
    it('should start one conversion factory and clean the temp directory', function (done) {
      converter.init({factories : 1, startFactory : true, tempPath : tempPath}, function () {
        converter.exit(function () {
          setTimeout(function () {
            var _tempContent = helper.walkDirSync(tempPath);
            assert.equal(_tempContent.length, 0);
            done();
          }, 4000);
        });
      });
    });
    it('should not delete files which come from another carbone instance or another program', function (done) {
      var _otherFile = path.join(tempPath, 'ovni.sql');
      fs.writeFileSync(_otherFile, 'test');
      converter.init({factories : 1, startFactory : true, tempPath : tempPath}, function () {
        converter.exit(function () {
          setTimeout(function () {
            var _tempContent = helper.walkDirSync(tempPath);
            assert.equal(_tempContent.length, 1);
            assert.equal(_tempContent[0], _otherFile);
            exec('rm -rf '+_otherFile, done);
          }, 4000);
        });
      });
    });
  });

});
