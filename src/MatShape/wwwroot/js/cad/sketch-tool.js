/* MatShape – what a tool of the sketcher is. The sketcher (sketcher.js) keeps the sketch and passes the pointer on; a tool answers with what it wants shown and changes the sketch through it.
   A tool lives from the moment it is chosen until another one is; its state is its own.

   click(e)              a click (e: an event of the view)
   move(e)               the pointer moved, at most once per picture; the sketcher draws afterwards
   down(e) drag(e) up(e) pressing, dragging (once per picture too), letting go
   cancel()              a second finger, a menu: what was pressed is not meant
   enter() escape()      true when the tool had something to end or to give up
   typed()               a size beside the pointer was typed
   preview()             curves that are shown as not there yet          marks() keys ('e:id', 'p:id.k') that are shown as chosen
   sizes()               { keys, values } for the fields beside the pointer, or null
   panel()               an element for the panel, or null
   drags                 dragging belongs to the tool, not to the view    draws   the pointer snaps (labels let it through) */

export class Tool {
  constructor(sk, name) { this.sk = sk; this.name = name; }
  click() {}
  move(e) { this.sk.lightUp(this.sk.hitAt(e)); }
  cancel() {}
  enter() { return false; }
  escape() { return false; }
  typed() {}
  preview() { return []; }
  marks() { return []; }
  sizes() { return null; }
  panel() { return null; }
  stop() {}
  /** Has it begun something that can be ended or given up? */
  get begun() { return false; }
}
