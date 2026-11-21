import copy, importlib.util, json, unittest, tempfile, hashlib
from pathlib import Path
root=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('acceptance',root/'scripts/acceptance.py');mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
class AcceptanceTests(unittest.TestCase):
 def setUp(self):self.data=json.loads((root/'docs/acceptance/register.json').read_text(encoding='utf-8'))
 def test_current(self):self.assertEqual(mod.validate(self.data),[])
 def test_missing_gate(self):self.data['gates'].pop();self.assertTrue(mod.validate(self.data))
 def test_duplicate(self):self.data['items'].append(copy.deepcopy(self.data['items'][0]));self.assertTrue(mod.validate(self.data))
 def test_missing_item(self):self.data['items'].pop();self.assertTrue(mod.validate(self.data))
 def test_hash(self):self.data['evidence'][0]['sha256']='0'*64;self.assertTrue(mod.validate(self.data))
 def test_missing_evidence(self):self.data['items'][0]['evidence']=['missing'];self.assertTrue(mod.validate(self.data))
 def test_parent(self):
  next(gate for gate in self.data['gates'] if gate['id']=='P0-02')['status']='accepted'
  self.assertTrue(mod.validate(self.data))
 def test_synthetic(self):self.data['items'][0].update(status='accepted',evidence=[self.data['evidence'][0]['id']]);self.assertTrue(mod.validate(self.data))
 def test_candidate(self):self.data['items'][0].update(status='accepted',artifact='candidate',evidence=[self.data['evidence'][0]['id']]);self.assertTrue(mod.validate(self.data))
 def test_candidate_patch(self):self.data['candidates'][0]['patchSha256']='0'*64;self.assertTrue(mod.validate(self.data))
 def test_original_false_release(self):
  ref=self.data['evidence'][0]['id'];self.data['evidence'][0]['level']='full-required-matrix'
  for v in self.data['items']:v.update(status='accepted',evidence=[ref])
  for g in self.data['gates']:g.update(status='accepted',evidence=[ref],requiredChildren=[self.data['items'][0]['id']])
  self.assertTrue(mod.validate(self.data))
 def test_wrong_source(self):self.data['items'][0]['sourceIdentity']='wrong';self.assertTrue(mod.validate(self.data))
 def test_wrong_owner(self):self.data['items'][0]['gateIds']=['P1-12'];self.assertTrue(mod.validate(self.data))
 def test_bad_status(self):self.data['gates'][0]['status']='green';self.assertTrue(mod.validate(self.data))
 def fixture(self):
  work=(root/'.work').resolve()
  directory=Path(tempfile.mkdtemp(prefix='acceptance-test-',dir=work)).resolve()
  assert directory.parent==work
  self.addCleanup(lambda: __import__('shutil').rmtree(directory))
  policy=json.loads((root/'docs/acceptance/requirements.json').read_text(encoding='utf-8'));scenarios=[]
  for v in policy['items']+policy['gates']:
   scenario=dict(id=v['id']+'-test-only',sampleSha256='1'*64,environment='test-only',target=dict(kind='baseline',sha256='2'*64));v.update(definition='complete',scenarios=[scenario]);scenarios.append(dict(**scenario,passed=True))
  path=directory/'receipt.json';path.write_text(json.dumps(dict(format='scenario-receipt-v1',passed=True,scenarios=scenarios)),encoding='utf-8')
  evidence=dict(id='complete-test-only',path=path.relative_to(root).as_posix(),sha256=hashlib.sha256(path.read_bytes()).hexdigest(),artifact='baseline',passed=True,level='test-only')
  self.data['evidence'].append(evidence)
  for v in self.data['items']+self.data['gates']:v.update(status='accepted',implementation='implemented',evidence=[evidence['id']])
  return policy,path,evidence
 def test_positive_complete_fixture(self):
  policy,_,_=self.fixture();errors=mod.validate(self.data,policy=policy);self.assertEqual(errors,[]);self.assertTrue(mod.release_ready(self.data,errors))
 def test_environment_mismatch(self):
  policy,_,_=self.fixture();policy['items'][0]['scenarios'][0]['environment']='different';self.assertTrue(mod.validate(self.data,policy=policy))
 def test_sample_mismatch(self):
  policy,_,_=self.fixture();policy['items'][0]['scenarios'][0]['sampleSha256']='3'*64;self.assertTrue(mod.validate(self.data,policy=policy))
 def test_receipt_failed(self):
  policy,p,e=self.fixture();body=json.loads(p.read_text());body['passed']=False;p.write_text(json.dumps(body));e['sha256']=hashlib.sha256(p.read_bytes()).hexdigest();self.assertTrue(mod.validate(self.data,policy=policy))
 def test_scenario_source_input_drift(self):
  policy,receipt,evidence=self.fixture()
  source=receipt.parent/'source.txt';source.write_text('verified source')
  relative=source.relative_to(root).as_posix()
  body=json.loads(receipt.read_text());body['inputs']=[dict(path=relative,sha256=mod.digest(source))]
  receipt.write_text(json.dumps(body));evidence['sha256']=mod.digest(receipt)
  self.assertEqual(mod.validate(self.data,policy=policy),[])
  source.write_text('changed source')
  self.assertIn('scenario input hash changed '+relative,mod.validate(self.data,policy=policy))
 def test_candidate_binary_missing(self):
  policy,_,_=self.fixture();policy['items'][0]['scenarios'][0]['target']=dict(kind='candidate',id='wi-event-diagnostics',sha256='4'*64);self.assertTrue(mod.validate(self.data,policy=policy))
 def test_command_map(self):self.data['items'][0]['commands']=['invented command'];self.assertTrue(mod.validate(self.data))
 def test_missing_requirement(self):
  policy=json.loads((root/'docs/acceptance/requirements.json').read_text(encoding='utf-8'))
  policy['items'].pop()
  self.assertIn('missing or unknown inventoried item',mod.validate(self.data,policy=policy))
 def test_execution_plan_missing_item(self):
  policy=mod.load_json(root/'docs/acceptance/requirements.json')
  plan=mod.load_json(root/policy['scenarioPlan']['path'])
  plan['entries'].pop()
  with tempfile.TemporaryDirectory(dir=root/'.work') as folder:
   path=Path(folder)/'plan.json'
   path.write_text(json.dumps(plan),encoding='utf-8')
   policy['scenarioPlan']=dict(path=path.relative_to(root).as_posix(),sha256=mod.digest(path))
   self.assertIn('execution plan item coverage changed',mod.validate(self.data,policy=policy))
 def test_execution_plan_wrong_owner_recipe(self):
  policy=mod.load_json(root/'docs/acceptance/requirements.json')
  plan=mod.load_json(root/policy['scenarioPlan']['path'])
  plan['entries'][0]['recipes']=['P1-11.SNAPSHOT']
  with tempfile.TemporaryDirectory(dir=root/'.work') as folder:
   path=Path(folder)/'plan.json'
   path.write_text(json.dumps(plan),encoding='utf-8')
   policy['scenarioPlan']=dict(path=path.relative_to(root).as_posix(),sha256=mod.digest(path))
   error='execution plan item ownership changed '+plan['entries'][0]['id']
   self.assertIn(error,mod.validate(self.data,policy=policy))
 def test_execution_plan_cannot_be_registered_as_receipt(self):
  policy=mod.load_json(root/'docs/acceptance/requirements.json')
  self.data['evidence'].append(dict(id='execution-plan',artifact='baseline',passed=True,**policy['scenarioPlan']))
  self.assertIn('receipt does not report success execution-plan',mod.validate(self.data,policy=policy))
 def test_candidate_binary_changed(self):
  policy,receipt,_=self.fixture();folder=receipt.parent
  binary=folder/'candidate.bin';binary.write_bytes(b'test artifact')
  patch=folder/'test.patch';patch.write_bytes(b'test patch')
  relative=lambda p:p.relative_to(root).as_posix()
  candidate_id='test-candidate'
  candidate_sha=mod.digest(binary);patch_sha=mod.digest(patch)
  build=folder/'build.json'
  build.write_text(json.dumps(dict(candidateBuilt=True,id=candidate_id,binaryPath=relative(binary),binarySha256=candidate_sha,patchSha256=patch_sha)))
  self.data['candidates'].append(dict(id=candidate_id,patch=relative(patch),patchSha256=patch_sha,binarySha256=candidate_sha,buildReceipt=relative(build),buildReceiptSha256=mod.digest(build)))
  scenario=policy['items'][0]['scenarios'][0]
  scenario['target']=dict(kind='candidate',id=candidate_id,sha256=candidate_sha)
  result=folder/'candidate-result.json';result.write_text(json.dumps(dict(format='scenario-receipt-v1',passed=True,scenarios=[dict(**scenario,passed=True)])))
  evidence=dict(id='candidate-test',path=relative(result),sha256=mod.digest(result),artifact='candidate',passed=True)
  self.data['evidence'].append(evidence);self.data['items'][0]['evidence']=[evidence['id']]
  self.assertEqual(mod.validate(self.data,policy=policy),[])
  evidence['artifact']='baseline'
  self.assertTrue(any('scenario artifact mismatch' in e for e in mod.validate(self.data,policy=policy)))
  evidence['artifact']='candidate';binary.write_bytes(b'altered test artifact')
  self.assertIn('candidate binary changed',mod.validate(self.data,policy=policy))
if __name__=='__main__':unittest.main()
