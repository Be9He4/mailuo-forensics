import copy, importlib.util, json, unittest, tempfile, hashlib
from pathlib import Path
root=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('acceptance',root/'scripts/acceptance.py');mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
class AcceptanceTests(unittest.TestCase):
 def setUp(self):
  self.data=mod.load_json(root/'docs/acceptance/register.json')
  (root/'.work').mkdir(exist_ok=True)
 def test_current(self):self.assertEqual(mod.validate(self.data),[])
 def test_valid_registration_can_still_block_release(self):
  policy,_,_=self.fixture()
  self.data['gates'][0]['status']='blocked'
  errors=mod.validate(self.data,policy=policy)
  self.assertEqual(errors,[])
  self.assertFalse(mod.release_ready(self.data,errors))
 def test_archive_cannot_prove_accepted_scenario(self):
  policy,_,evidence=self.fixture()
  evidence['archivedReason']='stale-inputs'
  errors=mod.validate(self.data,policy=policy)
  self.assertIn('missing matching scenario '+self.data['gates'][0]['id'],errors)
  self.assertFalse(mod.release_ready(self.data,errors))
 def test_active_missing_receipt_fails_instead_of_implicitly_archiving(self):
  policy,receipt,evidence=self.fixture()
  receipt.unlink()
  self.assertIn('missing or outside-workspace evidence '+evidence['id'],mod.validate(self.data,policy=policy))
 def test_archived_candidate_cannot_prove_a_scenario(self):
  policy,receiver,_=self.fixture()
  patch=receiver.parent/'archived.patch'
  patch.write_text('test patch')
  row=dict(id='archived-candidate',patch=patch.relative_to(root).as_posix(),patchSha256=mod.digest(patch),
           buildReceipt='artifacts/nonexistent-candidate-test-only.json',buildReceiptSha256='3'*64,
           binarySha256='4'*64,archivedReason='missing-file')
  self.data['candidates'].append(row)
  body=json.loads(receiver.read_text())
  target=dict(kind='candidate',id=row['id'],sha256=row['binarySha256'])
  result=body['scenarios'][0]
  result['target']=target
  path=receiver.parent/'archived-candidate.json'
  path.write_text(json.dumps(dict(format='scenario-receipt-v1',passed=True,scenarios=[result])))
  self.data['evidence'].append(dict(id='archived-candidate-test',artifact='candidate',passed=True,
                                    path=path.relative_to(root).as_posix(),sha256=mod.digest(path)))
  self.assertIn('scenario candidate identity mismatch '+result['id'],mod.validate(self.data,policy=policy))
 def test_missing_gate(self):self.data['gates'].pop();self.assertTrue(mod.validate(self.data))
 def test_duplicate(self):self.data['items'].append(copy.deepcopy(self.data['items'][0]));self.assertTrue(mod.validate(self.data))
 def test_missing_item(self):self.data['items'].pop();self.assertTrue(mod.validate(self.data))
 def test_hash(self):
  row=next(row for row in self.data['evidence'] if 'archivedReason' not in row)
  row['sha256']='0'*64
  self.assertIn('evidence hash changed '+row['id'],mod.validate(self.data))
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
  # Share only checked-in inventory topology with the production registry.
  self.data['candidates']=[]
  self.data['evidence']=[]
  work=(root/'.work').resolve()
  work.mkdir(exist_ok=True)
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
