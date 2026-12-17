"""T35–39. Synthetic compositor geometry only. No window or pointer access."""
from pathlib import Path
import hashlib
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0,str(Path(__file__).resolve().parent))
from free015 import pet, output, window

TOKEN='a'*32
KEY=('0x1',71)


class Ownership(unittest.TestCase):
    def setUp(self):
        self.code=window(focusHistoryID=1,workspace={'id':4})
        self.brave=window(**{'class':'brave-browser'},initialClass='brave-browser',
            pid=4321,stableId=83,address='0x2',title='Local Practice [Kattnip-'+TOKEN+'] - Brave')

    def geometry(self,win,identity=KEY,token=TOKEN,original=True):
        clients=([self.code] if original else [])+[win]
        return pet.geometry(win,[output()],clients,123,identity,token)

    def test_brave_must_be_paired_and_code_must_still_exist(self):
        self.assertTrue(self.geometry(self.brave))
        for key,value in [('title','Other page - Brave'),('title','[Kattnip-'+TOKEN+'] spoofed'),
                          ('initialClass','other'),('class','code'),('visible',False),('hidden',True)]:
            self.assertIsNone(self.geometry({**self.brave,key:value}))
        self.assertIsNone(self.geometry(self.brave,None))
        self.assertIsNone(self.geometry(self.brave,token='b'*32))
        self.assertIsNone(self.geometry(self.brave,token=''))
        self.assertIsNone(self.geometry(self.brave,original=False))

    def test_unknown_owner_no_pointer_request_locked_or_docked(self):
        c=pet.Companion.__new__(pet.Companion)
        c.wire=SimpleNamespace(locked=True)
        c.query=Mock(side_effect=AssertionError('no query while locked'))
        c.current=True
        self.assertFalse(c.tracking());self.assertIsNone(c.sample())
        c.wire.locked=False;c.focused=False;c.practice='';c.identity=KEY
        c.current=None
        self.assertFalse(c.tracking());self.assertIsNone(c.sample())
        c.practice=TOKEN
        c.query=Mock(return_value={'class':'other'})
        self.assertIsNone(c.sample());self.assertEqual(c.query.call_count,1)
        c.query.assert_called_once_with(b'activewindow')

    def test_stale_code_focus_accepts_only_paired_page_and_original_code_owner(self):
        c=pet.Companion.__new__(pet.Companion)
        c.pid=123;c.identity=KEY;c.practice=TOKEN;c.wire=SimpleNamespace(locked=False)
        c.origin=None;c.current=None;c.candidate=None;c.claim=1
        active=self.brave
        c.query=lambda k:{b'activewindow':active,b'monitors':[output()],b'clients':[active,self.code]}[k]
        c.focused=True
        self.assertTrue(c.sample())
        with patch.object(pet.fcntl,'flock'), patch.object(pet,'OutputPet'):
            c.check();c.check()
        self.assertEqual(c.current[0],('0x2',83))
        self.assertEqual(c.identity,KEY)
        c.focused=False
        self.assertTrue(c.sample())
        active={**self.brave,'title':'Unrelated - Brave'}
        self.assertIsNone(c.sample())
        active=window()
        self.assertEqual(c.sample()[0],KEY)
        active=window(stableId=72,address='0x3')
        self.assertIsNone(c.sample())
        c.focused=True;c.identity=None;active=self.brave
        self.assertIsNone(c.sample())

    def test_brave_title_events_keep_authorized_layer_and_hide_on_revocation(self):
        c=pet.Companion.__new__(pet.Companion)
        c.pid=123;c.identity=KEY;c.practice=TOKEN;c.focused=True
        c.current=self.geometry(self.brave);c.candidate=None
        c.query=Mock(return_value=self.brave);c.invalidate=Mock()
        c.title_changed(b'windowtitlev2',b'2,'+self.brave['title'].encode())
        c.title_changed(b'windowtitlev2',b'0x3,other app')
        c.title_changed(b'windowtitle',b'2')
        c.invalidate.assert_not_called()
        c.title_changed(b'windowtitlev2',b'0x2,Other tab - Brave')
        c.invalidate.assert_called_once()
        c.invalidate.reset_mock()
        c.handle(b'practice -')
        c.invalidate.assert_called_once()

    def test_immutable_renderer(self):
        source=(Path(__file__).resolve().parents[1]/'vscode/free015/pet.py').read_bytes()
        renderer=source[source.index(b'def tint('):source.index(b'def active_rectangle(')]
        self.assertEqual(hashlib.sha256(renderer).hexdigest(),'934d429df776d44da4ebc77cd6974226cb2237494c2ccb977a1e2ce78c220d77')
        self.assertIn(hashlib.sha256(source).hexdigest(),
                      (Path(__file__).resolve().parents[1]/'vscode/free015.js').read_text())


class Motion(unittest.TestCase):
    def setUp(self):
        self.bounds=KEY,(-1100,0,1000,720),{'A':(-1280,0,1280,720)}
        self.follow=pet.Pursuit()
        self.uv=pet.clamp(self.bounds[1],(-1000,100))
        self.follow.cursor=(-340,425)

    def step(self,n,held=False,still=False):
        self.uv=self.follow.step(self.bounds,self.uv,n/60,held,still)
        return pet.visible_point(self.bounds,self.uv)

    def test_lag_settle_offset_catch_and_release(self):
        self.assertTrue(-1000 < self.step(0)[0] < -900)
        points=[self.step(n) for n in range(1,80)]
        self.assertTrue(all(a[0] <= b[0] for a,b in zip(points,points[1:])))
        q=points[-1]
        self.assertLessEqual(abs(abs(q[0]+340)-78),6)
        self.assertLessEqual(abs(abs(q[1]-425)-55),6)
        self.follow.cursor=(q[0]+20,q[1]-5)
        self.assertEqual(self.step(80),q)
        self.follow.cursor=(q[0]-70,q[1]-30)
        self.assertEqual(self.step(81),q)
        self.follow.cursor=(-900,380)
        self.assertLess(self.step(82)[0],q[0])

    def test_keyboard_parking_hold_reduced_and_outside(self):
        parked=self.step(1,held=True)
        self.assertEqual(parked,self.step(2,still=True))
        self.follow.park(manual=True)
        self.assertEqual(parked,self.step(3))
        self.follow.park()
        self.follow.cursor=(5,-20)
        self.assertEqual(parked,self.step(4))
        self.follow.cursor=(-105,718)
        for i in range(5,90):
            x,y=self.step(i)
            self.assertTrue(-1075 <= x <= -125)
            self.assertTrue(25 <= y <= 695)

    def test_no_paint_before_native_handoff(self):
        c=pet.Companion.__new__(pet.Companion)
        c.pursuit=self.follow;c.current=self.bounds;c.uv=self.uv
        c.still=False;c.held=False;c.ready=False;c.origin=None;c.entered=None
        c.control=pet.Control();c.jelly=pet.Jelly()
        c.rebound=0;c.coord=None;c.busy=False
        c.views={'A':SimpleNamespace(configured=True,render=Mock())}
        c.handle(b'hold -300 255')
        old=pet.output;events=[];pet.output=events.append
        try:
            c.paint(1)
            self.assertEqual(events,['ready 15'])
            c.views['A'].render.assert_not_called()
            c.handle(b'present')
            c.paint(1.05)
            c.views['A'].render.assert_called_once()
        finally:
            pet.output=old

    def test_first_authorized_sample_anchors_bead_above_click_once(self):
        c=pet.Companion.__new__(pet.Companion)
        c.current=self.bounds;c.uv=self.uv;c.pursuit=self.follow;c.wire=SimpleNamespace(locked=False)
        c.control=pet.Control();c.ready=False;c.still=False;c.origin=None;c.entered=None
        c.handle(b'hold')
        def sample(y):
            c.cursor_data=('{"x":-500,"y":%d}' % y).encode()
            c.cursor_peer=Mock();c.cursor_peer.recv.return_value=b''
            c.cursor_reply(1)
        self.assertTrue(c.tracking())
        sample(310)
        self.assertEqual(pet.visible_point(c.current,c.uv),(-500,274))
        sample(425)
        self.assertEqual(pet.visible_point(c.current,c.uv),(-500,274))
        c.origin=None
        sample(15)
        self.assertEqual(pet.visible_point(c.current,c.uv),(-500,pet.PAD))
        c.still=True;c.origin=None
        self.assertFalse(c.tracking())
        sample(310)
        self.assertIsNone(c.origin)
        c.still=False;c.handle(b'hold -399 222');sample(310)
        self.assertEqual(c.origin,(-399,222))

    def test_one_bounded_cursor_response(self):
        c=pet.Companion.__new__(pet.Companion)
        c.cursor_peer=Mock();c.cursor_peer.recv.side_effect=[b'{"x":-500,',b'"y":310}',b'']
        c.cursor_data=b'';c.ready=True;c.pursuit=self.follow
        for i in range(3): c.cursor_reply(1)
        self.assertEqual(c.pursuit.cursor,(-500,310))
        self.assertEqual(c.cursor_data,b'');self.assertIsNone(c.cursor_peer)


if __name__=='__main__':
    unittest.main(verbosity=2)
