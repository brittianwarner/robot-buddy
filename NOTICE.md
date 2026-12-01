# Pip hardware port and external components

The Pip on-device port was undertaken in collaboration with ToschLogic. The neck choreography, expression poses and tuning in `apps/robot/src/motion/poses.rs`, and the local voice coloring in `apps/robot/src/piper.rs`, adapt behavior from ToschLogic's **butty** project. They are not independently invented Robot Buddy assets. Permission for this port does not itself document a separate MIT relicense or a grant to redistribute the original project or its model weights. butty at `c0ca680` contains no licence file. Nothing in this repository grants a relicence of butty or a right to redistribute it, its firmware or its models. Confirm applicable terms with the respective rights holders before distributing a downstream bundle.

The robot client does not link Piper or espeak-ng. Optional offline speech launches the separately installed Piper executable; GPL versions of Piper and its espeak-ng dependency retain their own terms. Redistributing those programs, rather than installing them separately, requires handling their licenses and applicable source-distribution obligations. Voice files have their own model cards. The full vision build dynamically links system OpenCV libraries. Keep their package notices and the license/model card of each separately installed inference model. No butty weights, recordings, or firmware sources are shipped here.

## Credits

- **butty** belongs to **ToschLogic**: <https://github.com/ToschLogic/butty>. Gage manages access to it. It is Pip's original robot: the 3D-printed body and CAD, the ESP32-S3 face firmware, the wiring, the "Hey Pip" wake model and a Python "brain" that this Rust port replaces on the Pi. No butty source, firmware, model or recording is copied into this repository. Paths below are cited at butty commit `c0ca680`.
- **ToschLogic** owns butty and collaborated on the port.
- This repository's own code is under the MIT [LICENSE](LICENSE). The butty-derived behaviour and the third-party components below are covered by the notes above, not by that grant alone.

## What adapts or depends on butty

These are the files that adapt butty behaviour or depend on butty assets, found by comparing the port with the butty tree at `c0ca680`:

| robot-buddy file | Relationship | butty source (`c0ca680`) |
| --- | --- | --- |
| `apps/robot/src/motion/poses.rs` | Neck gestures and dance, expression poses and their tuning, adapted from butty's motion behaviour | `brain/pipbrain/motion.py`, `brain/pipbrain/expressions.py` |
| `apps/robot/src/piper.rs` | Offline voice coloring (a slower Piper `--length-scale`, played back 1.3× faster for a higher voice), adapted from butty's Pip voice | `brain/pipbrain/voice.py`, `voice/pip_voice.py` |
| `apps/robot/src/face.rs` | Speaks the line protocol of butty's ESP32-S3 face firmware (`{"e":…}`, `{"look":…}`, `{"led":…}`, `{"g":…}`, `{"qr":…}`, `{"ping":…}`, `hello`/`hb`). It interoperates with that firmware and does not include it | `firmware/README.md` (protocol), `firmware/src/main.cpp` |
| `apps/robot/src/listen/wake.rs` | Loads butty's `hey_pip.onnx` wake classifier at run time. The model is not in this repository | `brain/models/wake/hey_pip.onnx` |

The hardware design (parts, wiring, CAD) is butty's: `SPEC.md`, `REV2.md`, `README.md`, `firmware/README.md`, `firmware/include/pins.h` and `cad/`. [DEPLOYMENT.md](DEPLOYMENT.md) summarises it as a wiring and verification reference, quoting pin numbers and servo IDs from butty with citations, and points to the butty repository.

## Third-party components

None of these are bundled in this repository or in the robot binary, except where a row says "linked". The licences are those published upstream at the time of writing. Check the version you install.

| Component | How Pip uses it | Licence (upstream) |
| --- | --- | --- |
| Rivet engine and `rivetkit`, `rivetkit-client`, `rivet-error` crates 3.1.1 | Engine runs in the server image. Crates linked | Apache-2.0 (`rivet-dev/rivet`, crate metadata) |
| Rig 0.46.0 | Linked into the server | MIT (crate metadata) |
| Piper (`OHF-Voice/piper1-gpl`) | Optional separate executable for the offline line | GPL-3.0 |
| espeak-ng | Piper's phonemizer, installed with Piper | GPL-3.0 |
| Piper voices | Operator-installed `.onnx` + `.onnx.json` | Per voice model card |
| whisper.cpp v1.9.6 (`ggml-org/whisper.cpp`) | Separate `whisper-cli` executable | MIT |
| Whisper `ggml-tiny.en.bin` | Operator-installed model | MIT (OpenAI Whisper weights, GGML conversion by whisper.cpp) |
| ONNX Runtime 1.20.1 | Loaded at run time through `ORT_DYLIB_PATH` (`ort` crate, MIT OR Apache-2.0) | MIT |
| openWakeWord `melspectrogram.onnx`, `embedding_model.onnx` v0.5.1 | Operator-installed wake frontend | Code Apache-2.0. The release weights carry no separate model licence, so review them before distribution (see `tests/pip-e2e/speech/assets.lock.json`) |
| OpenCV 4.10 | Dynamically linked system or private-prefix libraries (`pi-vision`), through the `opencv` crate (MIT) | Apache-2.0 |
| YuNet `face_detection_yunet_2023mar.onnx` (OpenCV Zoo) | Operator-installed face detector | MIT (model directory `LICENSE`) |
| SFace `face_recognition_sface_2021dec.onnx` (OpenCV Zoo) | Optional operator-installed recognizer | Apache-2.0 (model directory `LICENSE`) |
| `rpicam-apps`, `aplay`/`arecord` (alsa-utils), NetworkManager | OS packages called as separate processes | Per distribution package |

| Svelte 5, Threlte 8, Three.js | Bundled into the optional `/lab` virtual Pip UI (`apps/lab` -> `apps/server/src/lab/app.js`) | MIT |
| `@rivetkit/svelte` | Svelte 5 RivetKit actor runes adapter vendored in `apps/lab/vendor/rivetkit-svelte` | Apache-2.0 |

These notes record facts about provenance and licences. They are not legal advice. For anything you plan to redistribute, confirm the terms with the rights holders.
