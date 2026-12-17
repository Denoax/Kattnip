"""Offline rejection tests. No compositor, account, model or shell calls."""
from pathlib import Path
import importlib.util
import struct
import unittest

SCRIPT = Path(__file__).resolve().parents[1]/'vscode/free015/pet.py'
spec = importlib.util.spec_from_file_location('freepet', SCRIPT)
pet = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pet)


def output(name='A', **change):
    m = dict(id=0,name=name,dpmsStatus=True,x=-1280,y=0,width=1920,height=1080,
             scale=1.5,transform=0,focused=True,activeWorkspace={'id':5},specialWorkspace={})
    return {**m, **change}


def window(**change):
    w = dict(pid=123,initialClass='code',stableId=71,mapped=True,acceptsInput=True,
             visible=True,focusHistoryID=0,address='0x1',at=[-400,80],size=[760,530],
             workspace={'id':5},monitor=0,pinned=False,floating=False,fullscreen=0)
    return {**w, 'class':'code', **change}


class Bounds(unittest.TestCase):
    def setUp(self):
        self.first = output()
        self.second = output('B', id=1, x=0, width=1080, height=1920, scale=1.25,
                             transform=1, focused=False)
        self.monitors = [self.first,self.second]
        self.key = ('0x1',71)

    def geometry(self, active=None, others=(), identity=None):
        active = active or window()
        return pet.geometry(active,self.monitors,[active,*others],123,identity or self.key)

    def test_negative_origin_rotated_and_spanning(self):
        self.assertEqual(pet.active_rectangle(self.first),(-1280,0,1280,720))
        self.assertEqual(pet.active_rectangle(self.second),(0,0,1536,864))
        g = self.geometry()
        self.assertEqual(len(g[2]),2)
        for x in (-32,-12,-1,0,1,15,29):
            self.assertEqual(pet.visible_point(g,pet.clamp(g[1],(x,200))),(x,200))

    def test_clipping(self):
        g = self.geometry(window(at=[-1500,100],size=[1020,810]))
        self.assertEqual(g[1],(-1280,100,800,620))
        self.assertEqual(pet.visible_point(g,(0,1)),(-1255,695))
        self.second['y'] = 180
        g = self.geometry()
        self.assertEqual(pet.visible_point(g,(1,0)), (335,205))
        self.first['dpmsStatus'] = False
        self.assertIsNone(self.geometry())

    def test_identity(self):
        for bad in [dict(stableId=45),dict(pid=125),dict(address='0x2'),
                    dict(acceptsInput=False),dict(hidden=True),dict(focusHistoryID=1),
                    dict(visible=False),dict(workspace={'id':6}),{'class':'kitty'}]:
            self.assertIsNone(self.geometry(window(**bad)), bad)
        self.assertIsNone(pet.geometry(window(),self.monitors,[window(stableId=99)],123,None))
        self.first['focused']=False
        self.assertIsNone(self.geometry())

    def test_overlap(self):
        overlay = window(stableId=72,address='0xa',floating=True,focusHistoryID=1)
        self.assertIsNone(self.geometry(others=[overlay]))
        overlay['workspace'] = {'id':8}
        self.assertTrue(self.geometry(others=[overlay]))
        overlay['pinned'] = True
        self.assertIsNone(self.geometry(others=[overlay]))

    def test_rescale(self):
        for width in (80,420,1150,2256):
            area = (-120,74,width,650)
            uv = pet.clamp(area,(3100,-10))
            self.assertEqual(pet.point(area,uv),(-120+width-pet.PAD,74+pet.PAD))


class Input(unittest.TestCase):
    def test_release(self):
        c = pet.Control()
        for coord,clicked in [((100,100),True),((103,103),True),((103,104),False),
                              ((95,100),False),((200,45),False)]:
            c.press((100,100),(111,113))
            c.motion(coord)
            c.motion((100,100))
            self.assertEqual(c.release(),clicked)
            self.assertFalse(c.release())
        c.press((100,100),(111,113))
        c.cancel()
        self.assertFalse(c.release())

    def test_lock(self):
        w = pet.Wire.__new__(pet.Wire)
        calls = []
        w.invalidate = lambda: calls.append(w.locked)
        w.lock(0,b'')
        w.lock(1,b'')
        self.assertEqual(calls,[True,False])

    def test_entered_then_geometry_changed(self):
        c = pet.Companion.__new__(pet.Companion)
        c.current,c.entered,c.coord,c.sample = (1,1,1),1,(100,100),lambda:None
        c.control = pet.Control()
        c.control.press(c.coord,c.coord)
        c.epoch,c.serial = 7,15
        prior = pet.output
        events = []
        try:
            pet.output = events.append
            c.pointer(3,pet.uint(32,120,272,0))
        finally:
            pet.output = prior
        self.assertFalse(c.control.down)
        self.assertEqual(events,['cancel 7 15'])

    def test_mask(self):
        class Wire:
            wl_compositor = 1
            def new(self):
                return 55
            def send(self,obj,op,data=None):
                if obj == 55 and op == 1:
                    x,y,w,h = struct.unpack('iiii',data)
                    region.update((col,y) for col in range(x,x+w))
        view = pet.OutputPet.__new__(pet.OutputPet)
        view.surface,view.wire = 99,Wire()
        region = set()
        view.mask()
        self.assertFalse(region)
        view.mask(0,0,0,True)
        self.assertTrue(1250<len(region)<1310)
        self.assertIn((0,0),region)
        self.assertNotIn((19,19),region)
        self.assertNotIn((21,0),region)
        # 016 has a narrow offset crown and a broad foot.
        self.assertIn((7, -19), region)
        self.assertNotIn((-7, -19), region)
        self.assertIn((-15, 15), region)
        self.assertNotIn((-15, -15), region)
        self.assertNotIn((0, 21), region)  # shadow remains click-through
        region.clear()
        view.mask(0,0,1,True)
        self.assertNotIn((0,-19),region)


if __name__=='__main__':
    unittest.main(verbosity=2)
