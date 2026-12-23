# Examples

These are the examples in the "Examples" window of the playground. Every
example teaches something different, and the list goes from basic to advanced.

  * `examples.json` is the list of examples, in the order in which they are shown.
  * `<id>/main.go` is the program.
  * `<id>/circuit.json` has the parts and wires, in the same format as a saved
    project. The first part is the board.
  * `<id>/preview.webp` is a picture of 480x300 pixels with a transparent background.

To add an example, create these files and add the example to `examples.json`.

Run `make test-examples` to build all examples, for both the simulator and the
real board. This needs a local TinyGo with the files in `tinygo-patches`.
To only build some of them, run for example `examples/check.sh blink snake`.
